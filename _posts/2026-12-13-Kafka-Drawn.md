---
layout: post
title: "Kafka, Drawn: A Visual Study Guide to Apache Kafka"
description: "The log, producers, brokers, storage, replication, KRaft, consumer groups, transactions, queues and tiered storage, built up from first principles in 46 diagrams and five interactive explainers."
image:
  path: /images/kafka/00-live-topic.webp
  alt: "A live Kafka topic named orders with three partitions. Two producers append records whose colour is their key; each key always lands in the same partition. Consumer groups billing and analytics read at their own offsets."
date: 2026-12-13 10:00:00 +0530
categories: ["Distributed Systems", "Communication"]
tags: [kafka, messaging, kraft, replication, consumer-groups, transactions, distributed-systems]
read_time: "30 min read" # prose only; the reference list and the cheat-sheet tables inflate the computed estimate
published: true
---

<link rel="stylesheet" href="{{ '/assets/css/kafka-drawn.css' | relative_url }}?v={{ site.time | date: '%s' }}">

This post explains the design of Kafka in pictures and plain words, from one idea: a notebook that only gets new lines at the end.

Defaults are in the [cheat sheet](#defaults). Facts are current to **Apache Kafka 4.4 (October 2026)**<sup>[\[41\]](#ref-rel-4-4)</sup>.

> **Disclaimer.** This post is drafted with assistance from large language models (Claude Opus 5.5 and DeepSeek V4.1 Flash) based on Maros Orsak's Kafka series, Hello Interview's Kafka deep dive and the Apache Kafka 4.4 documentation. All content has been reviewed, edited, and verified against the Kafka documentation, the KIPs and the Kafka source code.
{: .prompt-info }

<div class="kd-stats" data-pagefind-ignore>
<div><b>f + 1</b><span>replicas survive f failures with Kafka's in-sync replica set, where majority quorums need 2f + 1</span></div>
<div><b>6,000×</b><span>faster to add records at the end of the log than at random places on a disk: 600 MB/s against 100 kB/s</span></div>
<div><b>0</b><span>ZooKeeper nodes since Kafka 4.0: metadata lives in a Raft log inside Kafka</span></div>
<div><b>4.4</b><span>the release this post follows (October 2026), with queues GA since 4.2</span></div>
</div>

## 1. The log at the center
{: #foundations }

Kafka is a shared notebook that many computers keep in step. Writers add lines only at the end, and each reader keeps its own bookmark. The technical name is a distributed, replicated, append-only **log**.
{: .kd-lead }

### Why a log
{: #why }

**The problem.** Four systems that produce data and four that need it require sixteen direct connections (left of [Figure 1](#fig-why-log)), each with its own format and answer to “what if the receiver is down?”.

![Left: four producing systems wired to four consuming systems gives sixteen pipelines. Right: the same eight systems connected through one Kafka topic need eight connections.](/images/kafka/01-why-log.webp){: .light }
![Left: four producing systems wired to four consuming systems gives sixteen pipelines. Right: the same eight systems connected through one Kafka topic need eight connections.](/images/kafka/01-why-log-dark.webp){: .dark }
*Figure 1. Point-to-point integration versus a shared log.*
{: #fig-why-log .figure }

**The choice.** Every system talks to one shared place: a Kafka **topic**, an ordered and durable list of **records** (right). Producers add records at the end, and consumers read them. The two sides need not know each other: a consumer can start next month and read last week’s data. Programs that follow fixed rules and read the same list in the same order reach the same result<sup>[\[43\]](#ref-kreps-log)</sup>.

![Left: a message queue hands each message to one consumer and deletes it after acknowledgement. Right: a Kafka partition keeps every record; several consumer groups read it at their own offsets and a new group can replay from the beginning.](/images/kafka/02-queue-vs-log.webp){: .light }
![Left: a message queue hands each message to one consumer and deletes it after acknowledgement. Right: a Kafka partition keeps every record; several consumer groups read it at their own offsets and a new group can replay from the beginning.](/images/kafka/02-queue-vs-log-dark.webp){: .dark }
*Figure 2. A queue deletes what it delivered; a log keeps it.*
{: #fig-queue-vs-log .figure }

**Log or queue.** A **queue** is a pile of tickets (left of [Figure 2](#fig-queue-vs-log)): one consumer takes a message and confirms it, and the queue deletes it. A **log** is a notebook (right): a read removes nothing. Each group of readers keeps its own bookmark, the **offset**: the line number where it reads next. A new group can replay everything from 0.

**The price.** The log keeps data that everybody has read, so Kafka deletes by age or size (**retention**), read or not.

One design records events in order (a commit log), feeds many readers (publish/subscribe), keeps data through machine failures, and feeds programs that compute on data as it arrives (stream processing)<sup>[\[1\]](#ref-see-intro)</sup>. Since Kafka 4.2 it can act as a [queue](#queues).

### The vocabulary
{: #vocabulary }

| Term | Meaning |
| --- | --- |
| Record | one line in the notebook: a key, a value and a timestamp. Only the first two may be null. |
| Topic | a named notebook, split into partitions |
| Partition | one ordered, append-only log; the unit of order, parallel work and replication |
| Offset | the line number of a record in its partition |
| Broker | a server that stores partitions and serves clients |
| Replica | a copy of a partition on a broker: one **leader** takes the writes, and **followers** copy it |
| In-sync replica set | the replicas caught up with the leader; only they may become leader |
| Consumer group | consumers that split the partitions of a topic between them |
| Controller | one of a few servers that keep the **metadata**: the map of who holds what |

![Three KRaft controllers, one of them active, manage the metadata of the whole cluster; every broker fetches it from the active controller. Three brokers each hold a replica of the three partitions of topic orders; each partition has one leader and two followers spread across brokers. Producers write to leaders, consumers fetch from leaders, followers replicate from leaders.](/images/kafka/03-cluster-anatomy.webp){: .light }
![Three KRaft controllers, one of them active, manage the metadata of the whole cluster; every broker fetches it from the active controller. Three brokers each hold a replica of the three partitions of topic orders; each partition has one leader and two followers spread across brokers. Producers write to leaders, consumers fetch from leaders, followers replicate from leaders.](/images/kafka/03-cluster-anatomy-dark.webp){: .dark }
*Figure 3. Anatomy of a cluster.*
{: #fig-cluster-anatomy .figure }

[Figure 3](#fig-cluster-anatomy) shows three choices. One **active** controller makes every change to the map, and the others hold copies. Each broker leads some partitions, so the write load is spread. No router sits in the middle: clients learn the map and connect straight to each leader. A consumer may read from a follower in its own data centre (**follower fetching**).

### The life of one record
{: #life }

![A producer serializes, partitions and batches a record, sends it to the partition leader, which appends it and parks the request in purgatory. Followers fetch the batch; when every in-sync replica has it the high watermark advances and the producer is acknowledged. A consumer fetches records below the high watermark and commits its offset to the group coordinator.](/images/kafka/04-life-of-a-record.webp){: .light }
![A producer serializes, partitions and batches a record, sends it to the partition leader, which appends it and parks the request in purgatory. Followers fetch the batch; when every in-sync replica has it the high watermark advances and the producer is acknowledged. A consumer fetches records below the high watermark and commits its offset to the group coordinator.](/images/kafka/04-life-of-a-record-dark.webp){: .dark }
*Figure 4. One record, from send() to a committed consumer offset.*
{: #fig-life-of-a-record .figure }

[Figure 4](#fig-life-of-a-record) is the whole path.

1. The **producer** picks a partition and sends the record, in a group of records (a **batch**), to that partition’s leader. If its map is stale, that broker usually refuses the batch and the producer looks the leader up again.
2. The **leader appends** the batch to its log.
3. **Followers fetch** it and append it to their copies. A follower that cannot keep up leaves the in-sync replica set ([why](#isr)).
4. The leader moves the **high watermark**, the line below which all in-sync replicas have the record. The record is **committed**: it survives the loss of any one in-sync replica.
5. The producer is **acknowledged**.
6. A **consumer fetches** it. Consumers receive only committed records.
7. The consumer **commits its offset**: it saves its bookmark with a broker, the **group coordinator**.

## 2. Writing: producers
{: #producer }

A producer decides three things for every record: which partition, how long to wait before sending, and when to call it safe.
{: .kd-lead }

### Keys pick partitions, and partitions decide order
{: #partitioning }

**The problem.** One order for a whole topic would force every write through one log on one machine. So Kafka keeps order **within one partition** only.

**The choice.** The producer puts the id of the thing that needs order (one user, one account) in the record’s **key**. A key may join several fields, such as region and user. By default, equal keys go to the same partition: `hash(key) % number of partitions`. A **hash** turns any bytes into a number that looks random but is always the same for those bytes. Kafka uses **murmur2**.

<div class="kd-widget" id="w-hash" data-widget="hash" data-pagefind-ignore hidden>
<p class="kd-widget-label"><span>Try it</span> Key to partition, computed with Kafka's murmur2</p>
<div class="kd-widget-body"><noscript>Type a key and choose a partition count to see which partition Kafka's murmur2 partitioner picks.</noscript></div>
</div>

![The key user-42 is encoded as UTF-8 bytes, hashed with murmur2, masked to a positive number and taken modulo six partitions, giving partition 4. Twelve sample keys spread unevenly over six partitions, and growing the topic from six to seven partitions moves nine of the twelve keys.](/images/kafka/05-partitioning.webp){: .light }
![The key user-42 is encoded as UTF-8 bytes, hashed with murmur2, masked to a positive number and taken modulo six partitions, giving partition 4. Twelve sample keys spread unevenly over six partitions, and growing the topic from six to seven partitions moves nine of the twelve keys.](/images/kafka/05-partitioning-dark.webp){: .dark }
*Figure 5. Key to partition, computed with Kafka's murmur2.*
{: #fig-partitioning .figure }

**The price.** Grow the topic from 6 to 7 partitions and 9 of the 12 keys in [Figure 5](#fig-partitioning) move. Kafka never moves old records, so the order across the change is lost. One busy key overloads one partition: a [hot partition](#hot).

> **The practical rule.** Choose the partition count of keyed topics up front, with headroom.
{: .prompt-tip }

Records **without a key** need no order. The producer fills one batch for one partition, then moves to the next (the **sticky partitioner**), and prefers faster brokers<sup>[\[31\]](#ref-kip-794)[\[21\]](#ref-docs-producer-configs)</sup>.

### Inside the producer: a postbox and a carrier
{: #producer-internals }

`producer.send(record)` sends nothing. It is a postbox: the application drops the record in and gets a receipt at once.

![The application thread runs interceptors, serializers and the partitioner, then appends the record to the open batch for its partition in the RecordAccumulator. A background sender thread drains ready batches, groups them by leader broker and sends one ProduceRequest per broker through the network client, which allows up to five in-flight requests per connection. Callbacks complete when the broker answers.](/images/kafka/06-producer-internals.webp){: .light }
![The application thread runs interceptors, serializers and the partitioner, then appends the record to the open batch for its partition in the RecordAccumulator. A background sender thread drains ready batches, groups them by leader broker and sends one ProduceRequest per broker through the network client, which allows up to five in-flight requests per connection. Callbacks complete when the broker answers.](/images/kafka/06-producer-internals-dark.webp){: .dark }
*Figure 6. Inside KafkaProducer.*
{: #fig-producer-internals .figure }

**The choice.** `send()` adds the record to the open batch of its partition, in a memory buffer (left of [Figure 6](#fig-producer-internals)). A background **thread** (a worker inside the program) takes the batches that are full or have waited a few milliseconds, and sends one request per broker (right). One request per record would cost a network round trip each. Batches give more **throughput** (records per second).

**The price.** The buffer has a fixed size. If the application runs ahead of the network, `send()` blocks, then fails. Failed sends are retried automatically.

### acks decides when “sent” means “safe”
{: #acks }

![Three timelines with producer, leader and follower lanes. acks=0: the producer never hears back. acks=1: the leader acknowledges after its own append, leaving a window where only the leader has the record. acks=all: the acknowledgement waits until followers have fetched the record and the high watermark has moved past it.](/images/kafka/07-acks-timelines.webp){: .light }
![Three timelines with producer, leader and follower lanes. acks=0: the producer never hears back. acks=1: the leader acknowledges after its own append, leaving a window where only the leader has the record. acks=all: the acknowledgement waits until followers have fetched the record and the high watermark has moved past it.](/images/kafka/07-acks-timelines-dark.webp){: .dark }
*Figure 7. acks=0, acks=1 and acks=all on a timeline.*
{: #fig-acks-timelines .figure }

- **`acks=0`: no receipt** ([Figure 7](#fig-acks-timelines)). A lost request stays lost.
- **`acks=1`: the leader has it.** If the leader dies before a follower copies the batch, an acknowledged write is gone.
- **`acks=all`: every in-sync replica has it.** The write survives the loss of any one of them. This is the default.

**The catch.** “All” means all *in-sync* replicas. If that set shrinks to the leader alone, `acks=all` protects no better than `acks=1`. So it is paired with **`min.insync.replicas`**: with a minimum of 2, the leader refuses writes when fewer than two replicas are in sync. Kafka has no “any 3 of 5 copies” rule ([why](#write-quorum)).

### Idempotence: retries without duplicates
{: #idempotence }

**The problem.** A request times out. Did it fail, or did only the *answer* get lost? In the second case, a blind retry writes the data twice (left of [Figure 8](#fig-idempotent-producer)).

![Left: without idempotence a lost acknowledgement makes the producer retry, and the leader appends the same three records twice. Right: with idempotence the batch carries a producer id and sequence numbers; on retry the leader sees sequence 7 to 9 again, acknowledges without appending, and the log holds one copy.](/images/kafka/08-idempotent-producer.webp){: .light }
![Left: without idempotence a lost acknowledgement makes the producer retry, and the leader appends the same three records twice. Right: with idempotence the batch carries a producer id and sequence numbers; on retry the leader sees sequence 7 to 9 again, acknowledges without appending, and the log holds one copy.](/images/kafka/08-idempotent-producer-dark.webp){: .dark }
*Figure 8. Idempotent producer: retries without duplicates.*
{: #fig-idempotent-producer .figure }

**The choice.** An operation is **idempotent** when a repeat changes nothing more. Kafka gets this with numbers, like numbered cheques (right). Each producer gets a **producer id** and numbers every batch for a partition with a **sequence number**. A retry carries the same numbers, so the leader answers “success” and writes nothing. A skipped number is an error, so records are never silently reordered. The id has an **epoch**, a version number that rises when the numbering starts again.

The leader remembers the last five batches of each producer. Idempotence is on by default and needs three settings.

- **`acks=all`.** An acknowledged record is on every in-sync replica, so the failure of a leader cannot remove it.
- **Retries on.** A resend after a lost answer is the case idempotence exists for.
- **At most five requests on the way**, per producer and per broker. A request is not a record: it carries one batch (up to 16 KiB, many records) for each partition the broker leads. Five is a window that refills as answers arrive, and every resend falls inside the five batches the leader remembers.

**The limit.** Idempotence covers the retries of one producer session. A restarted application, or writes to several partitions that must be all-or-nothing, need [transactions](#transactions).

### One batch format, from producer to consumer
{: #record-batch }

Producers send **record batches**, not single records, and brokers store those same batches, followers copy them and consumers receive them, unchanged. A batch is a sealed shipping container that nobody in between opens.

![A 61-byte batch header: base offset, batch length, partition leader epoch, magic, CRC, attributes, last offset delta, base and max timestamps, producer id, producer epoch, base sequence and record count, followed by records that store only deltas from the base offset and timestamp. The attributes field holds the compression codec, timestamp type, transactional and control flags.](/images/kafka/09-record-batch.webp){: .light }
![A 61-byte batch header: base offset, batch length, partition leader epoch, magic, CRC, attributes, last offset delta, base and max timestamps, producer id, producer epoch, base sequence and record count, followed by records that store only deltas from the base offset and timestamp. The attributes field holds the compression codec, timestamp type, transactional and control flags.](/images/kafka/09-record-batch-dark.webp){: .dark }
*Figure 9. The v2 record batch format.*
{: #fig-record-batch .figure }

The label on the container is a small header ([Figure 9](#fig-record-batch)). It holds what a broker needs without opening the batch, such as the offsets and a **checksum** that detects damaged bytes. The producer compresses the batch once, and only the consumer decompresses it<sup>[\[14\]](#ref-docs-msgformat)</sup>.

### Batching, measured
{: #batching }

![Bar charts from one laptop run: 4 KiB batches gave 29,180 records per second at 714 ms average latency; 32 KiB gave 137,552 per second at 115 ms; 128 KiB gave 222,717 per second at 6.4 ms. To run such a performance test, Kafka ships kafka-producer-perf-test.sh and kafka-consumer-perf-test.sh. --throughput -1 removes the rate limit; --warmup-records (since 4.2) leaves JVM warm-up out of the result; --key-distribution and --record-key-range (since 4.4) send keyed records. For numbers to trust, put brokers and clients on separate machines, repeat each run, and read the 99th-percentile latency as well as the average.](/images/kafka/10-chart-batch-size.webp){: .light }
![Bar charts from one laptop run: 4 KiB batches gave 29,180 records per second at 714 ms average latency; 32 KiB gave 137,552 per second at 115 ms; 128 KiB gave 222,717 per second at 6.4 ms. To run such a performance test, Kafka ships kafka-producer-perf-test.sh and kafka-consumer-perf-test.sh. --throughput -1 removes the rate limit; --warmup-records (since 4.2) leaves JVM warm-up out of the result; --key-distribution and --record-key-range (since 4.4) send keyed records. For numbers to trust, put brokers and clients on separate machines, repeat each run, and read the 99th-percentile latency as well as the average.](/images/kafka/10-chart-batch-size-dark.webp){: .dark }
*Figure 10. Producer batch size versus throughput and latency.*
{: #fig-chart-batch-size .figure }

In one run of Orsak’s test on a laptop<sup>[\[7\]](#ref-see-perf)</sup>, batches of 128 KiB in place of 4 KiB gave 7.6× the throughput, and the average **latency** (the delay of one record) *fell* from 714 ms to 6 ms ([Figure 10](#fig-chart-batch-size)).

## 3. Inside a broker
{: #broker }

A broker moves bytes between network connections and files. One slow operation must never block the rest.
{: .kd-lead }

### A request’s path: waiters in front, a kitchen behind
{: #request-path }

**The problem.** A busy broker holds tens of thousands of connections. One thread per connection would not scale.

**The choice.** A restaurant: a few waiters serve many tables, and a separate kitchen cooks. In software this is the **reactor pattern**<sup>[\[2\]](#ref-see-broker)</sup>.

![Clients connect to an acceptor, which hands each socket to one of three processor threads. Processors read and parse requests, mute the connection and put the request in the shared RequestChannel queue (500 slots). Eight I/O handler threads take requests, KafkaApis routes them by API key to the replica manager, coordinators or the controller. Responses go back through the same processor, which writes them and unmutes the connection.](/images/kafka/11-broker-pipeline.webp){: .light }
![Clients connect to an acceptor, which hands each socket to one of three processor threads. Processors read and parse requests, mute the connection and put the request in the shared RequestChannel queue (500 slots). Eight I/O handler threads take requests, KafkaApis routes them by API key to the replica manager, coordinators or the controller. Responses go back through the same processor, which writes them and unmutes the connection.](/images/kafka/11-broker-pipeline-dark.webp){: .dark }
*Figure 11. Request processing inside a broker.*
{: #fig-broker-pipeline .figure }

- **Steps 1–2 of [Figure 11](#fig-broker-pipeline).** A **network thread** reads one complete request and **mutes** the connection: it reads nothing more from that client until the answer is out. The producer’s other requests wait unread, and the broker handles one request per connection at a time.
- **Steps 3–4.** The request waits in a queue of fixed size until an **I/O thread** takes it.
- **Step 5.** A produce request goes to the replica manager, and **that is where the log is written**: the batch is checked and appended to the **active segment**, the file of that partition that takes new records. The request is answered at once, or it waits in [purgatory](#purgatory) for the followers (`acks=all`).
- **Steps 6–7.** The answer returns through the same network thread, which unmutes the connection.

**Why mute, and why a fixed queue.** Muting keeps the requests of one connection in order. A full queue stops the network threads from reading. This is **backpressure**: an overloaded broker slows its clients down instead of falling over<sup>[\[13\]](#ref-docs-design)</sup>.

### Purgatory: waiting without blocking a thread
{: #purgatory }

**The problem.** A produce request with `acks=all` must wait for the followers. A fetch on a quiet partition should wait for new data (a **long poll**). A thread that stood still for each would be lost.

**The choice.** A restaurant that hands out buzzers: the request is parked in a waiting room, the **purgatory**, and the thread is free.

![A produce request with acks=all and a fetch on a quiet partition cannot be answered at once, so the I/O thread parks them in the purgatory and is free. Each parked request gets a place on the watch list of its partition and a timer on a timing wheel. It leaves in one of two ways: an event on its partition, such as the followers copying the batch, answers it; or its deadline passes first, and it is answered anyway. The timing wheel has three rings of twenty slots, and more are added when needed: 1 ms slots for the next 20 ms, 20 ms slots for the next 400 ms and 400 ms slots for the next 8 seconds. A fetch due in 300 ms waits in the middle ring and moves to the inner ring when the turning hand reaches its slot.](/images/kafka/12-purgatory.webp){: .light }
![A produce request with acks=all and a fetch on a quiet partition cannot be answered at once, so the I/O thread parks them in the purgatory and is free. Each parked request gets a place on the watch list of its partition and a timer on a timing wheel. It leaves in one of two ways: an event on its partition, such as the followers copying the batch, answers it; or its deadline passes first, and it is answered anyway. The timing wheel has three rings of twenty slots, and more are added when needed: 1 ms slots for the next 20 ms, 20 ms slots for the next 400 ms and 400 ms slots for the next 8 seconds. A fetch due in 300 ms waits in the middle ring and moves to the inner ring when the turning hand reaches its slot.](/images/kafka/12-purgatory-dark.webp){: .dark }
*Figure 12. The purgatory: a waiting room with a timer for each request.*
{: #fig-purgatory .figure }

Each parked request is on a **watch list** for its partition, so an event there wakes the right requests ([Figure 12](#fig-purgatory)). Its timer sits on a **hierarchical timing wheel**: rings of time slots, like the hands of a clock, which stay cheap with tens of thousands of timers<sup>[\[44\]](#ref-confluent-purgatory)</sup>.

## 4. Storage: the log on disk
{: #storage }

A partition on disk is a directory of files, and the choices that make it fast are time-tested.
{: .kd-lead }

### A partition is a row of segments
{: #segments }

![Directory listing of partition orders-0: each segment is a .log file named after its first offset plus .index, .timeindex and optional .txnindex files; the active segment also has a producer-state snapshot; leader-epoch-checkpoint and partition.metadata sit beside them. On the right the three segments are drawn along the offset axis and the rules that roll a new segment are listed.](/images/kafka/13-partition-on-disk.webp){: .light }
![Directory listing of partition orders-0: each segment is a .log file named after its first offset plus .index, .timeindex and optional .txnindex files; the active segment also has a producer-state snapshot; leader-epoch-checkpoint and partition.metadata sit beside them. On the right the three segments are drawn along the offset axis and the rules that roll a new segment are listed.](/images/kafka/13-partition-on-disk-dark.webp){: .dark }
*Figure 13. A partition on disk.*
{: #fig-partition-on-disk .figure }

**The choice.** The log of a partition is a row of **segments**, files named after their first offset ([Figure 13](#fig-partition-on-disk)). Each has two small indexes: by offset and by time. Only the newest, the **active segment**, is written. Older ones are sealed.

**Why.** Kafka removes old data as whole files, the cheapest operation of a file system. Nothing is rewritten, and after a crash only the newest data must be checked<sup>[\[3\]](#ref-see-storage)[\[15\]](#ref-docs-log)</sup>.

### Finding offset N
{: #lookup }

**The problem.** A consumer asks for “records from offset 1,000,742”. The broker must find the byte position without reading a gigabyte.

![Step one finds the segment whose base offset is the floor of the target: 1,000,000. Step two binary-searches that segment's sparse offset index for the largest entry not above relative offset 742: entry 712 at byte 94,862. Step three scans batch headers in the .log file from that byte until the batch holding 742, offsets 735 to 751, and serves from its start.](/images/kafka/14-offset-lookup.webp){: .light }
![Step one finds the segment whose base offset is the floor of the target: 1,000,000. Step two binary-searches that segment's sparse offset index for the largest entry not above relative offset 742: entry 712 at byte 94,862. Step three scans batch headers in the .log file from that byte until the batch holding 742, offsets 735 to 751, and serves from its start.](/images/kafka/14-offset-lookup-dark.webp){: .dark }
*Figure 14. Finding offset 1,000,742.*
{: #fig-offset-lookup .figure }

**The choice.** Kafka finds a record like a word in a dictionary ([Figure 14](#fig-offset-lookup)). Pick the segment by its name. Search its **sparse index**, which lists only some records, by repeated halving. Then scan forward a little. A complete index would be almost as heavy as the data.

The broker sends the whole batch that contains the offset, and the consumer’s library drops the records before it. Cutting the batch would mean copying it into the broker’s memory. A whole batch can go straight from the disk to the network, a shortcut called **zero-copy** ([below](#fast)).

### Why the log is fast
{: #fast }

Kafka trusts the disk and the operating system more than most systems do<sup>[\[13\]](#ref-docs-design)</sup>.

![Left: on the spinning-disk array in the Kafka docs, linear writes ran at about 600 MB/s and random writes at about 100 kB/s, a 6000 times gap. Right: a read and write copy chain makes four copies between disk, page cache, user buffer, socket buffer and network card; sendfile lets the kernel send straight from the page cache, leaving one final copy to the card.](/images/kafka/15-why-fast.webp){: .light }
![Left: on the spinning-disk array in the Kafka docs, linear writes ran at about 600 MB/s and random writes at about 100 kB/s, a 6000 times gap. Right: a read and write copy chain makes four copies between disk, page cache, user buffer, socket buffer and network card; sendfile lets the kernel send straight from the page cache, leaving one final copy to the card.](/images/kafka/15-why-fast-dark.webp){: .dark }
*Figure 15. Sequential I/O, page cache and zero-copy.*
{: #fig-why-fast .figure }

- **Writing in a row beats writing at random places.** On the six ordinary hard drives the Kafka design notes measured, writing in a row ran at about 600 MB/s and at random places at about 100 kB/s: about 6,000 times faster (left of [Figure 15](#fig-why-fast)).
- **The operating system’s memory is the cache.** Writes go to the **page cache**, the spare memory in which the operating system mirrors recent file data. Most consumers read the newest data, so they are served from memory. Kafka stores nothing twice.
- **Zero-copy.** The operating system sends bytes straight from the page cache to the network card; they never pass through Kafka (right). This works because the bytes on disk are already in the format the consumer needs.
  - **Network encryption (TLS)** breaks the shortcut: each connection needs its own encrypted bytes, so the broker must read them into its memory.
  - **Disk encryption (encryption at rest)** keeps it: the operating system decrypts files before they reach the page cache.
  - **Keep both on**, and add CPU if TLS makes it the limit.

> **What about fsync?** A database forces each write onto the disk (`fsync`) before it confirms. By default Kafka does not: its safety comes from **copies on several machines plus a recovery protocol**<sup>[\[47\]](#ref-vanlightly-fsync)[\[24\]](#ref-docs-topic-configs)</sup>. [Eligible Leader Replicas](#elr) closes the one case where that was not enough.
{: .prompt-tip }

### Retention and compaction
{: #retention }

A topic has two cleanup policies, which can be combined.

![Top: with delete retention of seven days, the oldest segment whose newest record is nine days old is deleted whole and the log start offset moves to 10,000. Bottom: compaction builds an offset map of the latest offset per key over the dirty part of the log and rewrites it, keeping K1=f, K4=g, the K3 tombstone, K2=h and K5=i; offsets keep their numbers and the active segment is untouched.](/images/kafka/16-retention-compaction.webp){: .light }
![Top: with delete retention of seven days, the oldest segment whose newest record is nine days old is deleted whole and the log start offset moves to 10,000. Bottom: compaction builds an offset map of the latest offset per key over the dirty part of the log and rewrites it, keeping K1=f, K4=g, the K3 tombstone, K2=h and K5=i; offsets keep their numbers and the active segment is untouched.](/images/kafka/16-retention-compaction-dark.webp){: .dark }
*Figure 16. Delete retention and log compaction.*
{: #fig-retention-compaction .figure }

**Delete** (top of [Figure 16](#fig-retention-compaction), the default) removes whole old segments, by age or size, so data can stay a little longer than the limit. It never looks at consumers: a group that falls too far behind loses the data it did not read, and follows its `auto.offset.reset` setting (oldest data, newest data, or fail).

**Compact** (bottom) keeps only the newest value for each key. The topic becomes a table that a new service can load from the start: “the current address of every customer”, not every change.

- **Offsets keep their numbers.** Compaction leaves gaps.
- **A delete is a record too.** Customer 42 closes the account. Without a delete, the last address of key 42 stays in the table forever, and every service that starts later loads it. Old lines cannot be erased, so the producer appends a **tombstone**: key 42 with a null value (not an empty value). Compaction removes the older values of key 42, and the tombstone after a day. The day lets slow consumers see the delete. A compacted topic refuses a record without a key.
- **The active segment is never compacted.** The promise is “the latest value of each key survives”, not “old values vanish at once”<sup>[\[13\]](#ref-docs-design)</sup>.

## 5. Replication: one leader, a moving set of followers
{: #replication }

Kafka keeps several copies of every partition. The rules decide when a write is safe, and which copy may take over when a broker dies.
{: .kd-lead }

### Leaders, followers and the high watermark
{: #hw }

Each partition has one **leader**, which takes all writes, and **followers**, which pull from it. The **log end offset (LEO)** of a replica is where its next record goes. The **high watermark (HW)** is the line below which records are **committed**: present on every in-sync replica. The leader sets it to the *smallest* LEO among the in-sync replicas.

<div class="kd-widget" id="w-replication" data-widget="replication" data-pagefind-ignore hidden>
<p class="kd-widget-label"><span>Try it</span> Stepping through the high watermark</p>
<div class="kd-widget-body"><noscript>Step through one acks=all produce and watch each replica's log end offset and high watermark.</noscript></div>
</div>

![Four snapshots of three replicas. One: the leader appends offsets 5 and 6, LEO 7, HW still 5. Two: both followers fetch from offset 5 and append, but the leader does not know yet. Three: their next fetches report offset 7, so the leader sets HW to the minimum LEO across the in-sync replica set, 7, and acknowledges the producer; broker 3 learns HW 7 in that response. Four: broker 2 learns HW 7 on its next fetch.](/images/kafka/17-replication-hw.webp){: .light }
![Four snapshots of three replicas. One: the leader appends offsets 5 and 6, LEO 7, HW still 5. Two: both followers fetch from offset 5 and append, but the leader does not know yet. Three: their next fetches report offset 7, so the leader sets HW to the minimum LEO across the in-sync replica set, 7, and acknowledges the producer; broker 3 learns HW 7 in that response. Four: broker 2 learns HW 7 on its next fetch.](/images/kafka/17-replication-hw-dark.webp){: .dark }
*Figure 17. Stepping through the high watermark.*
{: #fig-replication-hw .figure }

In [Figure 17](#fig-replication-hw), the leader learns what a follower holds one fetch late, and the follower learns the new high watermark later still.

**Why no consumer reads above the high watermark.** Records above it exist on some replicas only. If the leader died, a consumer would have seen data that “never happened”<sup>[\[4\]](#ref-see-replication)</sup>.

### The in-sync replica set
{: #isr }

**The problem.** If a write waited for *every* replica, one slow disk would stop the partition.

**The choice.** Each partition keeps an **in-sync replica set**: its leader plus the followers that keep up. A walking group leaves a slow member behind and takes it back later.

![Broker 3 stalls; after replica.lag.time.max.ms the leader sends AlterPartition to shrink the in-sync replica set to brokers 1 and 2; the controller checks epochs, writes a PartitionChangeRecord and returns partition epoch 43. Later broker 3 catches up, the leader immediately counts it for the high watermark and asks to expand the in-sync replica set, committed as epoch 44.](/images/kafka/18-isr-alterpartition.webp){: .light }
![Broker 3 stalls; after replica.lag.time.max.ms the leader sends AlterPartition to shrink the in-sync replica set to brokers 1 and 2; the controller checks epochs, writes a PartitionChangeRecord and returns partition epoch 43. Later broker 3 catches up, the leader immediately counts it for the high watermark and asks to expand the in-sync replica set, committed as epoch 44.](/images/kafka/18-isr-alterpartition-dark.webp){: .dark }
*Figure 18. In-sync replica set shrink and expand through AlterPartition.*
{: #fig-isr-alterpartition .figure }

A follower that is behind for 30 seconds is dropped and returns once caught up ([Figure 18](#fig-isr-alterpartition)). The leader does not decide alone: it asks the controller, which records the change with a new version number, the **partition epoch**. With one referee and one written record, two brokers that believe they lead cannot hold different lists. While a change is on its way, the leader waits for the *larger* of the two sets<sup>[\[28\]](#ref-kip-497)</sup>.

### Durability vs availability
{: #durability }

Three settings decide what a write survives: the **replication factor** of the topic (how many copies), its **`min.insync.replicas`**, and the **`acks`** of the producer.

<div class="kd-widget" id="w-durability" data-widget="durability" data-pagefind-ignore hidden>
<p class="kd-widget-label"><span>Try it</span> Durability and availability explorer</p>
<div class="kd-widget-body"><noscript>Choose a replication factor, min.insync.replicas, acks and how many brokers are down.</noscript></div>
</div>

![Left: to survive one broker failure, Kafka needs 2 copies of a partition and a majority vote needs 3; to survive two failures, Kafka needs 3 and a majority vote needs 5. Kafka waits for every in-sync copy, so each copy is complete and can take over. Right: with 3 copies of a partition, a table shows what happens to one new write for each producer setting when no broker, one broker or two brokers are down. With acks=1 the write is confirmed after one copy. With acks=all it is confirmed on every in-sync copy. The topic setting min.insync.replicas is the fewest in-sync copies for which such a write is accepted. With fewer, the leader refuses the write: the producer retries for up to 2 minutes and then reports an error, and no confirmed write is lost. The usual production setting, acks=all with a minimum of 2, survives one broker failure with no pause and no loss.](/images/kafka/19-quorum-durability.webp){: .light }
![Left: to survive one broker failure, Kafka needs 2 copies of a partition and a majority vote needs 3; to survive two failures, Kafka needs 3 and a majority vote needs 5. Kafka waits for every in-sync copy, so each copy is complete and can take over. Right: with 3 copies of a partition, a table shows what happens to one new write for each producer setting when no broker, one broker or two brokers are down. With acks=1 the write is confirmed after one copy. With acks=all it is confirmed on every in-sync copy. The topic setting min.insync.replicas is the fewest in-sync copies for which such a write is accepted. With fewer, the leader refuses the write: the producer retries for up to 2 minutes and then reports an error, and no confirmed write is lost. The usual production setting, acks=all with a minimum of 2, survives one broker failure with no pause and no loss.](/images/kafka/19-quorum-durability-dark.webp){: .dark }
*Figure 19. Copies per write, and refused writes.*
{: #fig-quorum-durability .figure }

**Why not a majority vote (left of [Figure 19](#fig-quorum-durability)).** Many systems commit a write when a *majority* of the replicas has it, so they need 2*f*+1 replicas to survive *f* failures. Kafka commits only when *every* in-sync replica has the record. So each is a complete copy and can lead, and *f*+1 replicas are enough<sup>[\[13\]](#ref-docs-design)</sup>.

**The price (right).** When the set shrinks, somebody must decide whether writes continue with fewer copies. `min.insync.replicas` is that decision. Take replication factor 3, `acks=all` and a minimum of 2, the usual production setting. Every acknowledged write is on at least two brokers. With one broker down, writes continue. With two down, producers get an error and retry: Kafka loses availability, not data.

> **The defaults are not production settings.** The broker defaults are `min.insync.replicas=1` and replication factor 1<sup>[\[23\]](#ref-docs-broker-configs)</sup>: one copy. Set 3 and 2 explicitly.
{: .prompt-warning }

- **There is no “any 3 of 5” rule.**{: #write-quorum } Replication factor 5 with a minimum of 3 waits for **every** in-sync replica, not the fastest three. There is no read quorum: any one in-sync replica holds every committed record, so a consumer reads from one.
- **If every in-sync replica is gone**, the partition waits. `unclean.leader.election.enable=true` lets an out-of-date replica lead: availability returns, and records are silently lost. It is off by default.

Each topic chooses between **consistency** (no acknowledged write is lost) and **availability** (a write is always accepted)<sup>[\[12\]](#ref-hello)</sup>.

### Leader epochs: where to cut the log
{: #epochs }

**The problem.** After a leader change, replicas can disagree about the end of the log, and somebody must cut records off. Where?

![KIP-101 scenario 1. Before: follower A has m2 but its high watermark says 1; after a restart it truncates m2, then leader B dies and A becomes leader without the committed m2. After: A asks where epoch 0 ends, learns offset 2, keeps m2 and becomes leader with it.](/images/kafka/20-leader-epoch.webp){: .light }
![KIP-101 scenario 1. Before: follower A has m2 but its high watermark says 1; after a restart it truncates m2, then leader B dies and A becomes leader without the committed m2. After: A asks where epoch 0 ends, learns offset 2, keeps m2 and becomes leader with it.](/images/kafka/20-leader-epoch-dark.webp){: .dark }
*Figure 20. Leader epochs versus high-watermark truncation.*
{: #fig-leader-epoch .figure }

**The old rule lost data (left of [Figure 20](#fig-leader-epoch)).** A restarted follower cut its log back to its own high watermark, which runs one fetch late. It could delete a committed record and become leader without it.

**The choice (right).** Every term of leadership gets a number, the **leader epoch**, stamped on every batch. A restarted follower asks the leader “where does my latest epoch end?” and cuts there<sup>[\[25\]](#ref-kip-101)</sup>. The same question removes records that an old leader wrote and nobody copied.

### A cut-off old leader cannot commit
{: #fencing }

The dangerous failure in any system with a leader is the **zombie**: an old leader that is cut off, does not know it, and still accepts writes.

![Broker 1 leads partition orders-0 in leader epoch 5, then loses contact with the controller. After 9 seconds without heartbeats the controller fences broker 1 and makes broker 2 the leader in epoch 6. Brokers 2 and 3 learn epoch 6, and broker 3 now copies from broker 2 only. A producer with an old map sends an acks=all write to broker 1. Broker 1 saves it, but no follower copies it, so it is never committed. To commit alone it asks the controller to shrink the in-sync replica set to itself; the request carries epoch 5: it is lost in the network cut, and the controller would refuse it anyway, because 5 is older than 6. The producer gets no OK, later refreshes its map and retries on broker 2, where the write is copied and confirmed. When contact returns, broker 1 sees epoch 6, becomes a follower and deletes the write that it never committed.](/images/kafka/21-zombie-fencing.webp){: .light }
![Broker 1 leads partition orders-0 in leader epoch 5, then loses contact with the controller. After 9 seconds without heartbeats the controller fences broker 1 and makes broker 2 the leader in epoch 6. Brokers 2 and 3 learn epoch 6, and broker 3 now copies from broker 2 only. A producer with an old map sends an acks=all write to broker 1. Broker 1 saves it, but no follower copies it, so it is never committed. To commit alone it asks the controller to shrink the in-sync replica set to itself; the request carries epoch 5: it is lost in the network cut, and the controller would refuse it anyway, because 5 is older than 6. The producer gets no OK, later refreshes its map and retries on broker 2, where the write is copied and confirmed. When contact returns, broker 1 sees epoch 6, becomes a follower and deletes the write that it never committed.](/images/kafka/21-zombie-fencing-dark.webp){: .dark }
*Figure 21. A cut-off old leader cannot commit writes.*
{: #fig-zombie-fencing .figure }

In [Figure 21](#fig-zombie-fencing), the controller stops hearing from broker 1. It **fences** the broker (stops trusting it) and makes broker 2 the leader in epoch 6. A producer with an old map sends an `acks=all` batch to broker 1. The followers know epoch 6 and fetch from broker 2, so broker 1’s high watermark cannot move. To commit alone, it must shrink the in-sync set, but that request carries epoch 5, so the controller refuses it. The producer times out and retries on broker 2.

**The design idea: version numbers, not clocks.** Nobody needs broker 1 to notice it lost. The epoch is a **fencing token**: every replication request carries one, and the receiver refuses any number older than its own.

| Epoch | Rises when | Refuses |
| --- | --- | --- |
| **Broker epoch** | a broker registers | requests from an earlier run of that broker |
| **Leader epoch** | the leader of a partition changes | requests with an old epoch |
| **Partition epoch** | the leader or the in-sync set changes | out-of-date changes to the set |

> **The exact promise.** No write acknowledged with `acks=all` is lost. Writes the zombie acknowledged with `acks=1` *are* lost.
{: .prompt-info }

### Eligible Leader Replicas close the last gap
{: #elr }

Kafka acknowledges writes before they reach the disk. One chain of failures broke that reasoning<sup>[\[34\]](#ref-kip-966)[\[48\]](#ref-vanlightly-kip966)</sup>.

![Two rows over five moments with replication factor 3 and min.insync.replicas 2. At T1 broker 0 is cut off and leaves the in-sync replica set. At T2 broker 1 is cut off too: the set {2} is below the minimum, so the high watermark stops and broker 1 still holds every committed record. At T3 broker 2 loses power and with it the end of its log. Without ELR, broker 2 stays the last in-sync replica, is elected again after it restarts, and the others cut committed records to match. With ELR, the controller remembers broker 1 as an eligible leader replica, drops broker 2 because it restarted after a crash, and elects broker 1 because the in-sync set is empty, so nothing is lost. A leader is an in-sync replica if one is alive; only if the in-sync set is empty, a live ELR member, the first in the replica list; if both are empty, the last known leader, which can lose records.](/images/kafka/22-elr.webp){: .light }
![Two rows over five moments with replication factor 3 and min.insync.replicas 2. At T1 broker 0 is cut off and leaves the in-sync replica set. At T2 broker 1 is cut off too: the set {2} is below the minimum, so the high watermark stops and broker 1 still holds every committed record. At T3 broker 2 loses power and with it the end of its log. Without ELR, broker 2 stays the last in-sync replica, is elected again after it restarts, and the others cut committed records to match. With ELR, the controller remembers broker 1 as an eligible leader replica, drops broker 2 because it restarted after a crash, and elects broker 1 because the in-sync set is empty, so nothing is lost. A leader is an in-sync replica if one is alive; only if the in-sync set is empty, a live ELR member, the first in the replica list; if both are empty, the last known leader, which can lose records.](/images/kafka/22-elr-dark.webp){: .dark }
*Figure 22. Eligible Leader Replicas and the last replica standing.*
{: #fig-elr .figure }

**The problem (top of [Figure 22](#fig-elr)).** The in-sync set shrinks to one broker. That broker loses power, and with it committed records that were still in memory. It restarts as the only in-sync replica, leads with a shortened log, and the others cut their logs to match.

**The choice (bottom): two rules.** The high watermark does not advance while the set is below the minimum, so a replica that left just before still holds every committed record. The controller remembers such replicas as **Eligible Leader Replicas (ELR)** and elects one if the in-sync set is empty<sup>[\[19\]](#ref-docs-elr)</sup>. A replica that restarts after a crash leaves the list.

## 6. The control plane: KRaft
{: #kraft }

Somebody must keep the map of the cluster: brokers, topics, partition leaders and in-sync sets, settings and access rules ([Figure 25](#fig-metadata-log)). This is the **control plane**: it carries no application data. Since Kafka 4.0 the map is always a log, kept by the controllers with **KRaft** (Kafka Raft).
{: .kd-lead }

### Why ZooKeeper had to go
{: #zk }

For ten years the map lived in ZooKeeper, a separate service, and one broker pushed every change to the others.

![Left: in ZooKeeper mode one broker is elected controller through ZooKeeper, keeps metadata in ZooKeeper and pushes LeaderAndIsr and UpdateMetadata requests to every broker. Right: in KRaft mode three controllers replicate the \_\_cluster\_metadata log with Raft, and brokers pull metadata changes from the active controller.](/images/kafka/23-zk-vs-kraft.webp){: .light }
![Left: in ZooKeeper mode one broker is elected controller through ZooKeeper, keeps metadata in ZooKeeper and pushes LeaderAndIsr and UpdateMetadata requests to every broker. Right: in KRaft mode three controllers replicate the \_\_cluster\_metadata log with Raft, and brokers pull metadata changes from the active controller.](/images/kafka/23-zk-vs-kraft-dark.webp){: .dark }
*Figure 23. ZooKeeper mode versus KRaft mode.*
{: #fig-zk-vs-kraft .figure }

**The problem (left of [Figure 23](#fig-zk-vs-kraft)).** Two systems to run. A slow takeover, because a new controller first loaded the whole map. Brokers with different views, because changes were pushed one by one. A ceiling of about 200,000 partitions<sup>[\[6\]](#ref-see-kraft)[\[29\]](#ref-kip-500)</sup>.

**The choice (right): the map is a log.** Kafka already knows how to replicate a log. The active controller appends every change to it. Standby controllers copy it and keep the state in memory, so a takeover is fast. Brokers pull the same log. A KRaft cluster ran 2 million partitions in Confluent’s tests<sup>[\[46\]](#ref-confluent-kraft)</sup>, and since Kafka 4.0 it is the only mode<sup>[\[37\]](#ref-rel-4-0)[\[16\]](#ref-docs-kraft)</sup>.

### Raft, the Kafka way
{: #raft }

**The problem.** The controllers must agree on one log, although any of them can fail.

**The choice.** **Raft**, a method for agreement: a change counts when a **majority** has stored it, and a majority elects the leader. KRaft keeps Kafka’s habits: offsets, epochs and pull<sup>[\[30\]](#ref-kip-595)</sup>.

![Left: a voter that hears nothing from the leader for controller.quorum.fetch.timeout.ms first runs a pre-vote, then becomes a candidate, bumps its epoch and asks for votes; with a majority it becomes leader and announces itself with BeginQuorumEpoch. Right: the rules for granting a vote, and fetch-based replication where followers pull with their last fetched epoch and truncate if the leader reports a divergence.](/images/kafka/24-kraft-election.webp){: .light }
![Left: a voter that hears nothing from the leader for controller.quorum.fetch.timeout.ms first runs a pre-vote, then becomes a candidate, bumps its epoch and asks for votes; with a majority it becomes leader and announces itself with BeginQuorumEpoch. Right: the rules for granting a vote, and fetch-based replication where followers pull with their last fetched epoch and truncate if the leader reports a divergence.](/images/kafka/24-kraft-election-dark.webp){: .dark }
*Figure 24. KRaft leader election and replication.*
{: #fig-kraft-election .figure }

**Election (left of [Figure 24](#fig-kraft-election)).** A follower that cannot reach the leader for 2 seconds first asks the others “would you vote for me?”. This **pre-vote** stops a controller that was cut off for a moment from disturbing a healthy group<sup>[\[35\]](#ref-kip-996)</sup>.

**The vote rule (right).** A voter gives one vote per epoch, and only to a candidate whose log is at least as complete as its own. Every committed record is on a majority, and two majorities always share a member. So the winner holds every committed record.

**Why a majority here, and an in-sync set for data.** Data partitions use the cheaper in-sync model because the controller is their referee. The controllers have no referee above them.

### Cluster metadata is a log
{: #metadata-log }

![The \_\_cluster\_metadata log runs from offset 0 to 6,000 with snapshots at 1,000 and 4,000; records before the first snapshot are deleted. Broker A is caught up at 6,000, broker B fetches records 4,501 to 6,000, and a new broker fetches the leader’s snapshot at 4,000 and replays from there. Each broker applies a delta to its current metadata image to get the next image. A snapshot is a file of records that rebuilds the map at one offset; each node, controller or broker, writes its own from memory. It is not a disk snapshot and not compaction. The map holds brokers and controllers, topics and partitions with their replicas, leaders, epochs, in-sync sets and ELR, configs, quotas and feature versions, access rules, SCRAM credentials and delegation tokens, and producer id blocks. It holds no records, no consumer offsets or groups, and no transaction or share-group state: brokers keep those in internal topics.](/images/kafka/25-metadata-log.webp){: .light }
![The \_\_cluster\_metadata log runs from offset 0 to 6,000 with snapshots at 1,000 and 4,000; records before the first snapshot are deleted. Broker A is caught up at 6,000, broker B fetches records 4,501 to 6,000, and a new broker fetches the leader’s snapshot at 4,000 and replays from there. Each broker applies a delta to its current metadata image to get the next image. A snapshot is a file of records that rebuilds the map at one offset; each node, controller or broker, writes its own from memory. It is not a disk snapshot and not compaction. The map holds brokers and controllers, topics and partitions with their replicas, leaders, epochs, in-sync sets and ELR, configs, quotas and feature versions, access rules, SCRAM credentials and delegation tokens, and producer id blocks. It holds no records, no consumer offsets or groups, and no transaction or share-group state: brokers keep those in internal topics.](/images/kafka/25-metadata-log-dark.webp){: .dark }
*Figure 25. The metadata log, snapshots and broker catch-up.*
{: #fig-metadata-log .figure }

- **Snapshots (top of [Figure 25](#fig-metadata-log)).** Every change is one record, and a replay from zero gets slower as the log grows. So every node regularly writes a **snapshot**, the complete state at one offset, and the log before it can go.
- **No waiting (bottom).** A broker holds the map as an **image** that never changes. New records produce a new image, so a reader never waits for a writer. The active controller makes all changes on **one thread**, in one order.

### Brokers join, and stay in by heartbeat
{: #heartbeats }

![A broker registers with the active controller and receives a broker epoch. It starts fenced, catches up on metadata, and is unfenced after a heartbeat saying it is ready. It heartbeats every two seconds; after nine seconds without one it is fenced, its leaderships move and it leaves every in-sync replica set. For a controlled shutdown it asks to shut down and the controller moves its leaders first. What changes without a restart: every topic setting and its cluster default, thread counts, message.max.bytes, TLS keystores and listeners, quotas, ACLs and group settings change live with kafka-configs.sh. More partitions, a new replication factor, new brokers, controllers and feature upgrades are online but move data or keys. Other broker settings such as replica.lag.time.max.ms, default.replication.factor, broker.session.timeout.ms, controller.quorum settings and log.dirs, Kafka upgrades and OS patches need a restart, one broker at a time; a controlled shutdown moves leaders first, so with replication factor 3 and min.insync.replicas 2 clients see only short retries. Client settings need an application restart. Fewer partitions, a new node id or role, and a new offsets.topic.num.partitions are not possible in place. Real unavailability comes from replication factor 1, too few in-sync replicas for acks=all writes, all in-sync replicas down with unclean election off, or controllers without a majority.](/images/kafka/26-broker-lifecycle.webp){: .light }
![A broker registers with the active controller and receives a broker epoch. It starts fenced, catches up on metadata, and is unfenced after a heartbeat saying it is ready. It heartbeats every two seconds; after nine seconds without one it is fenced, its leaderships move and it leaves every in-sync replica set. For a controlled shutdown it asks to shut down and the controller moves its leaders first. What changes without a restart: every topic setting and its cluster default, thread counts, message.max.bytes, TLS keystores and listeners, quotas, ACLs and group settings change live with kafka-configs.sh. More partitions, a new replication factor, new brokers, controllers and feature upgrades are online but move data or keys. Other broker settings such as replica.lag.time.max.ms, default.replication.factor, broker.session.timeout.ms, controller.quorum settings and log.dirs, Kafka upgrades and OS patches need a restart, one broker at a time; a controlled shutdown moves leaders first, so with replication factor 3 and min.insync.replicas 2 clients see only short retries. Client settings need an application restart. Fewer partitions, a new node id or role, and a new offsets.topic.num.partitions are not possible in place. Real unavailability comes from replication factor 1, too few in-sync replicas for acks=all writes, all in-sync replicas down with unclean election off, or controllers without a majority.](/images/kafka/26-broker-lifecycle-dark.webp){: .dark }
*Figure 26. Broker registration, heartbeats and fencing.*
{: #fig-broker-lifecycle .figure }

In [Figure 26](#fig-broker-lifecycle), a broker registers and gets a **broker epoch**, a badge number for this run. An older badge is refused. The broker starts **fenced**, known but not trusted with leadership, until it has read the map. Then it sends a **heartbeat**, a regular “I am alive” message. After 9 seconds of silence the controller fences it, moves its leaderships and drops it from every in-sync set. Before a planned stop, the broker asks, and the controller moves its leaderships first (a **controlled shutdown**).

### Combined nodes or dedicated controllers
{: #deployment }

![Left: three nodes each run both a controller and a broker. Right: three dedicated controllers with node ids 0 to 2 and three brokers with node ids 3 to 5, as Strimzi test containers create them.](/images/kafka/27-combined-vs-dedicated.webp){: .light }
![Left: three nodes each run both a controller and a broker. Right: three dedicated controllers with node ids 0 to 2 and three brokers with node ids 3 to 5, as Strimzi test containers create them.](/images/kafka/27-combined-vs-dedicated-dark.webp){: .dark }
*Figure 27. Combined versus dedicated KRaft roles.*
{: #fig-combined-vs-dedicated .figure }

A node is a broker, a controller, or both ([Figure 27](#fig-combined-vs-dedicated)). **Combined** nodes suit small clusters, but a busy broker can starve its own controller<sup>[\[16\]](#ref-docs-kraft)</sup>. **Dedicated** controllers run away from the data load. 2N+1 controllers survive N failures.

## 7. Reading: consumers and groups
{: #consumers }

A consumer is a bookmark in a log. A group divides the partitions of its topics between its members.
{: .kd-lead }

### A consumer is a cursor
{: #cursor }

Consumers **pull**. With push, the broker must guess how fast each consumer can go, and can flood a slow one. With pull, a consumer asks when it is ready, and one that is behind gets bigger batches<sup>[\[13\]](#ref-docs-design)[\[12\]](#ref-hello)</sup>.

![A partition log from offset 0 to 23. Offsets 0 to 2 are gone to retention; 3 to 9 are processed and committed; 10 to 13 are fetched and being processed; 14 to 17 are fetchable; 18 and 19 belong to an open transaction; 20 to 23 are not yet replicated. Markers show log start offset 3, committed offset 10, position 14, last stable offset (LSO) 18, high watermark (HW) 20 and log end offset (LEO) 24. The LSO is the first offset of the oldest open transaction: its records may still be aborted, so read\_committed consumers stop there, and later records wait to keep the log order. The HW is the line below which every in-sync replica has the records, and the LEO is the offset that the next record gets.](/images/kafka/28-consumer-offsets-view.webp){: .light }
![A partition log from offset 0 to 23. Offsets 0 to 2 are gone to retention; 3 to 9 are processed and committed; 10 to 13 are fetched and being processed; 14 to 17 are fetchable; 18 and 19 belong to an open transaction; 20 to 23 are not yet replicated. Markers show log start offset 3, committed offset 10, position 14, last stable offset (LSO) 18, high watermark (HW) 20 and log end offset (LEO) 24. The LSO is the first offset of the oldest open transaction: its records may still be aborted, so read\_committed consumers stop there, and later records wait to keep the log order. The HW is the line below which every in-sync replica has the records, and the LEO is the offset that the next record gets.](/images/kafka/28-consumer-offsets-view-dark.webp){: .dark }
*Figure 28. Offsets that matter to a consumer.*
{: #fig-consumer-offsets-view .figure }

Because the log keeps everything, the state of a consumer for one partition is one number ([Figure 28](#fig-consumer-offsets-view)).

- **Committed offset.** The saved bookmark: where the group continues after a crash.
- **Position.** The next offset to read. The records between the two are in process, and a crash now means they are processed again.
- **Last stable offset.** Where `read_committed` consumers wait: the start of the oldest open [transaction](#read-committed).
- **High watermark.** No consumer reads beyond it.

**Consumer lag** is the distance from the committed offset to the high watermark.

### Groups divide partitions; a coordinator keeps score
{: #coordinator }

A **consumer group** is a set of consumers with the same `group.id`. Each partition goes to **one member**, because two readers on one partition would process its records out of order. Each group gets every record<sup>[\[5\]](#ref-see-groups-internals)</sup>.

![The group id billing hashes with Java String.hashCode to minus 109,829,509; its absolute value modulo 50 partitions is 9, so the leader of \_\_consumer\_offsets-9, broker 2, is the coordinator. That partition holds offset commits keyed by group, topic and partition and group metadata, compacted to the latest value per key.](/images/kafka/29-coordinator-lookup.webp){: .light }
![The group id billing hashes with Java String.hashCode to minus 109,829,509; its absolute value modulo 50 partitions is 9, so the leader of \_\_consumer\_offsets-9, broker 2, is the coordinator. That partition holds offset commits keyed by group, topic and partition and group metadata, compacted to the latest value per key.](/images/kafka/29-coordinator-lookup-dark.webp){: .dark }
*Figure 29. Finding a group's coordinator.*
{: #fig-coordinator-lookup .figure }

**The choice.** The bookmarks live in an internal [compacted](#retention) topic. The group name is hashed onto one of its 50 partitions, and the broker that leads that partition is the **group coordinator** ([Figure 29](#fig-coordinator-lookup)). No extra database is needed, and failover comes free: the new leader of that partition takes over.

### The classic protocol: a team meeting
{: #classic }

When a member joins or leaves, the partitions must be dealt out again: a **rebalance**. The **classic** method, the client default in 4.x, is a team meeting.

![A new member C3 sends JoinGroup; the coordinator moves to PreparingRebalance and tells existing members through heartbeats. All members rejoin; after the join barrier the coordinator sends the leader C1 every member's subscription and generation 8, and the others only the generation. C1 computes the assignment on the client and sends it in SyncGroup; after the sync barrier every member receives its partitions and the group is Stable. The coordinator is a broker, not the controller: the leader of the \_\_consumer\_offsets partition that holds the group's bookmarks. It runs the meeting but does not read the subscriptions or the plan. The leader is one of the consumers, chosen by the coordinator; it computes the plan in its own code, so the rules change with a client release, not a broker upgrade.](/images/kafka/30-classic-rebalance.webp){: .light }
![A new member C3 sends JoinGroup; the coordinator moves to PreparingRebalance and tells existing members through heartbeats. All members rejoin; after the join barrier the coordinator sends the leader C1 every member's subscription and generation 8, and the others only the generation. C1 computes the assignment on the client and sends it in SyncGroup; after the sync barrier every member receives its partitions and the group is Stable. The coordinator is a broker, not the controller: the leader of the \_\_consumer\_offsets partition that holds the group's bookmarks. It runs the meeting but does not read the subscriptions or the plan. The leader is one of the consumers, chosen by the coordinator; it computes the plan in its own code, so the rules change with a client release, not a broker upgrade.](/images/kafka/30-classic-rebalance-dark.webp){: .dark }
*Figure 30. The classic JoinGroup and SyncGroup rebalance.*
{: #fig-classic-rebalance .figure }

Everybody joins again, one consumer, the group **leader**, computes the plan *in the client*, and every member collects its part ([Figure 30](#fig-classic-rebalance)). The group gets a new **generation** number, one more epoch: a member that missed the meeting cannot commit for a partition it no longer owns.

**Why in the client.** Applications could change the assignment logic without a broker upgrade. **The price:** complex clients, and a full stop of the group at every change.

![Classic groups move from Empty to PreparingRebalance when a member joins, to CompletingRebalance when all have joined, and to Stable when the leader syncs; any membership change sends a Stable group back to PreparingRebalance. Consumer-protocol groups move from Empty to Assigning when the group epoch rises, to Reconciling while members converge, and to Stable when all reach the target.](/images/kafka/31-group-states.webp){: .light }
![Classic groups move from Empty to PreparingRebalance when a member joins, to CompletingRebalance when all have joined, and to Stable when the leader syncs; any membership change sends a Stable group back to PreparingRebalance. Consumer-protocol groups move from Empty to Assigning when the group epoch rises, to Reconciling while members converge, and to Stable when all reach the target.](/images/kafka/31-group-states-dark.webp){: .dark }
*Figure 31. Consumer group states, classic and new protocol.*
{: #fig-group-states .figure }

[Figure 31](#fig-group-states) compares the group states of the classic and the [new](#kip848) protocol.

**Two checks that a member is alive.** Heartbeats from a background thread catch a dead process. A time limit between two requests for records (calls to `poll()`) catches a live but stuck process<sup>[\[8\]](#ref-see-groups-practical)</sup>. **Static membership** (a fixed id) lets a consumer that restarts quickly keep its partitions without a rebalance.

### Assignors decide who gets what
{: #assignors }

An **assignor** is the rule that deals the partitions.

<div class="kd-widget" id="w-assign" data-widget="assign" data-pagefind-ignore hidden>
<p class="kd-widget-label"><span>Try it</span> Assignment playground</p>
<div class="kd-widget-body"><noscript>Change the strategy, the partitions and the consumers to see who gets what.</noscript></div>
</div>

![Topics A and B with five partitions each and three consumers. Range assigns per topic, giving 4, 4 and 2 partitions. Round-robin assigns all ten in one circle, giving 4, 3 and 3. When C3 leaves, round-robin recomputes from scratch and moves six partitions; sticky keeps existing ownership and moves only C3's three. Every assignor counts partitions, not CPU or load, so a small and a big machine get the same share. To give a big machine more work, run more consumers on it, write a classic-protocol assignor that weighs members by data in their subscription, or use a share group, where faster consumers take more records.](/images/kafka/32-assignors.webp){: .light }
![Topics A and B with five partitions each and three consumers. Range assigns per topic, giving 4, 4 and 2 partitions. Round-robin assigns all ten in one circle, giving 4, 3 and 3. When C3 leaves, round-robin recomputes from scratch and moves six partitions; sticky keeps existing ownership and moves only C3's three. Every assignor counts partitions, not CPU or load, so a small and a big machine get the same share. To give a big machine more work, run more consumers on it, write a classic-protocol assignor that weighs members by data in their subscription, or use a share group, where faster consumers take more records.](/images/kafka/32-assignors-dark.webp){: .dark }
*Figure 32. Assignment playground.*
{: #fig-assignors .figure }

- **Range** ([Figure 32](#fig-assignors)) gives partition *k* of every topic to the same consumer. That helps to join topics that share keys, but the first consumers get more.
- **Round-robin** deals like cards: better balance, but it forgets who had what.
- **Sticky** moves as little as possible, because each moved partition means a pause and lost local state<sup>[\[22\]](#ref-docs-consumer-configs)</sup>.

Consumers beyond the number of partitions sit **idle**. [Share groups](#queues) lift this cap.

### Rebalances without stopping the world
{: #cooperative }

The cost of a rebalance is the time partitions go unread.

![Per-partition timelines when C3 joins a group where C1 owns p0 to p2 and C2 owns p3 to p5. Eager: every partition pauses during the join and sync barriers, then p2 and p5 move to C3. Cooperative: two rounds, only p2 and p5 pause. KIP-848: the coordinator tells C1 and C2 to release p2 and p5 through heartbeats and hands them to C3; nothing else pauses.](/images/kafka/33-rebalance-timelines.webp){: .light }
![Per-partition timelines when C3 joins a group where C1 owns p0 to p2 and C2 owns p3 to p5. Eager: every partition pauses during the join and sync barriers, then p2 and p5 move to C3. Cooperative: two rounds, only p2 and p5 pause. KIP-848: the coordinator tells C1 and C2 to release p2 and p5 through heartbeats and hands them to C3; nothing else pauses.](/images/kafka/33-rebalance-timelines-dark.webp){: .dark }
*Figure 33. Eager, cooperative and KIP-848 rebalances compared.*
{: #fig-rebalance-timelines .figure }

- **Eager** (top of [Figure 33](#fig-rebalance-timelines)). Every member gives up *all* its partitions, although only two move.
- **Cooperative** (middle). Members keep their partitions, and a second round moves only what must move<sup>[\[27\]](#ref-kip-429)</sup>.
- **KIP-848** (bottom), a Kafka Improvement Proposal. Without a meeting, the coordinator tells each member, through its heartbeat, what to release and what to take.

### The next-generation protocol: KIP-848
{: #kip848 }

KIP-848, production-ready since Kafka 4.0, moves the planning from the clients to the coordinator<sup>[\[32\]](#ref-kip-848)[\[17\]](#ref-docs-crp)</sup>: a manager who sends each person a private note.

![Four moments after C3 joins. The coordinator bumps the group epoch to 8 and computes a target: C1 p0 p1, C2 p3 p4, C3 p2 p5. C1 is told to revoke p2 and moves to epoch 8 once it acknowledges; C2 does the same with p5; C3 receives p2 and then p5 as they are released. The group goes Assigning, Reconciling, Reconciling, Stable.](/images/kafka/34-kip848.webp){: .light }
![Four moments after C3 joins. The coordinator bumps the group epoch to 8 and computes a target: C1 p0 p1, C2 p3 p4, C3 p2 p5. C1 is told to revoke p2 and moves to epoch 8 once it acknowledges; C2 does the same with p5; C3 receives p2 and then p5 as they are released. The group goes Assigning, Reconciling, Reconciling, Stable.](/images/kafka/34-kip848-dark.webp){: .dark }
*Figure 34. KIP-848 reconciliation through heartbeats.*
{: #fig-kip848 .figure }

Version numbers drive it ([Figure 34](#fig-kip848)). The **group epoch** rises when anything changes, and the coordinator computes a new plan on the broker. Each member has a **member epoch**, the version of the plan it has reached; commits from an older one are refused. A partition goes to its new owner only after the old owner has released it, so a slow member delays only its own partitions.

**The price.** Client-side assignors are gone. Consumers opt in for now, and it is planned as the default in 5.0<sup>[\[40\]](#ref-rel-4-3)</sup>.

### Commit timing decides what a crash costs
{: #commits }

“Delivered once, twice or never” follows from *when the consumer moves its bookmark, relative to the work*.

![Three timelines. Commit before processing: a crash mid-batch loses records 15 to 19, at most once. Commit after processing: a crash before the commit reprocesses 10 to 19, at least once. Transactional: outputs and the offset commit are written in one Kafka transaction; a crash aborts both, so a read\_committed reader sees each result once.](/images/kafka/35-commit-semantics.webp){: .light }
![Three timelines. Commit before processing: a crash mid-batch loses records 15 to 19, at most once. Commit after processing: a crash before the commit reprocesses 10 to 19, at least once. Transactional: outputs and the offset commit are written in one Kafka transaction; a crash aborts both, so a read\_committed reader sees each result once.](/images/kafka/35-commit-semantics-dark.webp){: .dark }
*Figure 35. Commit timing and delivery semantics.*
{: #fig-commit-semantics .figure }

- **At most once** (top of [Figure 35](#fig-commit-semantics)). Bookmark first, then work. A crash loses records.
- **At least once.** Work first, then bookmark. A crash repeats work. This is the usual choice, with work that is safe to repeat: “set the balance to 50”, not “add 10”.
- **Exactly once (Kafka to Kafka).** Write the results *and* the bookmark in one Kafka **transaction**.

By default the bookmark moves automatically every 5 seconds. For control, commit by hand after the work.

## 8. Exactly once: transactions
{: #transactions }

Idempotence stops duplicates from retries. A transaction commits writes to several partitions, plus the consumer’s bookmark, all together or not at all.
{: .kd-lead }

### A two-phase commit, run by a coordinator
{: #txn }

**The problem.** The typical loop is **consume → transform → produce**. A crash between “write the output” and “move the bookmark” produces the output twice.

**The choice.** A **two-phase commit**, run by a **transaction coordinator** inside the brokers<sup>[\[45\]](#ref-confluent-txn)</sup>. Phase one writes the decision down in one safe place. Phase two tells every partition. Once the decision is on paper, the outcome is fixed even if the coordinator crashes: its successor finishes the job.

<div class="kd-widget" id="w-txn" data-widget="txn" data-figure="fig-transaction-flow" data-pagefind-ignore hidden>
<p class="kd-widget-label"><span>Step through</span> One transaction, message by message</p>
<div class="kd-widget-body"></div>
</div>

![A transactional producer finds its transaction coordinator and calls InitProducerId, which bumps its epoch and fences older instances. It produces transactional batches; with transaction version 2 the partition leaders add the partitions to the transaction server-side. It adds the consumer group's offsets with AddOffsetsToTxn and TxnOffsetCommit, then sends EndTxn. The coordinator writes PrepareCommit, sends COMMIT markers to every partition involved and writes CompleteCommit. Costs: each transaction adds about three round trips, several replicated writes to the transaction log and one marker per partition, about 3% of throughput with a commit every 100 ms. read\_committed readers see nothing before the markers, so longer transactions add delay, and an open one holds back its partitions. Transactions cover Kafka only.](/images/kafka/36-transaction-flow.webp){: .light }
![A transactional producer finds its transaction coordinator and calls InitProducerId, which bumps its epoch and fences older instances. It produces transactional batches; with transaction version 2 the partition leaders add the partitions to the transaction server-side. It adds the consumer group's offsets with AddOffsetsToTxn and TxnOffsetCommit, then sends EndTxn. The coordinator writes PrepareCommit, sends COMMIT markers to every partition involved and writes CompleteCommit. Costs: each transaction adds about three round trips, several replicated writes to the transaction log and one marker per partition, about 3% of throughput with a commit every 100 ms. read\_committed readers see nothing before the markers, so longer transactions add delay, and an open one holds back its partitions. Transactions cover Kafka only.](/images/kafka/36-transaction-flow-dark.webp){: .dark }
*Figure 36. The transaction protocol.*
{: #fig-transaction-flow .figure }

Three ideas carry [Figure 36](#fig-transaction-flow).

- **A fence.** The producer registers a fixed `transactional.id`, and the coordinator raises its epoch. An older instance with the same id, a zombie, is refused.
- **The bookmark is inside.** The input offsets are written as *pending* and become visible only with the commit.
- **Markers.** After the decision is logged, a **commit marker** (or abort marker) is appended to every partition involved<sup>[\[18\]](#ref-docs-txn)</sup>.

**The price.**

- **Per transaction, not per record:** about three extra round trips, log writes and a marker per partition. A commit every 100 ms costs about 3% of throughput<sup>[\[45\]](#ref-confluent-txn)</sup>.
- **Readers wait** for the commit: long transactions add delay ([why](#read-committed)).
- **One open transaction per producer.**

> **Transactions cover Kafka only.** A database write in the same loop needs its own protection against repeats, and many pipelines end in one.
{: .prompt-warning }

### What read\_committed consumers see
{: #read-committed }

**The problem.** The records of a transaction are in the log *before* the decision.

![A partition with non-transactional records, a committed transaction T1, an aborted transaction T2 and an open transaction T3, plus a commit marker at offset 6 and an abort marker at offset 10. The last stable offset is 8, where T3 begins. read\_uncommitted consumers get every data record below the high watermark; read\_committed consumers get offsets 0, 1, 3, 4 and 7 and wait at offset 8 until T3 finishes.](/images/kafka/37-read-committed.webp){: .light }
![A partition with non-transactional records, a committed transaction T1, an aborted transaction T2 and an open transaction T3, plus a commit marker at offset 6 and an abort marker at offset 10. The last stable offset is 8, where T3 begins. read\_uncommitted consumers get every data record below the high watermark; read\_committed consumers get offsets 0, 1, 3, 4 and 7 and wait at offset 8 until T3 finishes.](/images/kafka/37-read-committed-dark.webp){: .dark }
*Figure 37. What read\_committed and read\_uncommitted consumers see.*
{: #fig-read-committed .figure }

**The choice.** By default a consumer gets everything below the high watermark, aborted records included ([Figure 37](#fig-read-committed)). A **`read_committed`** consumer stops at the **last stable offset**, where the oldest open transaction starts. The transaction’s records may still be aborted, so they must wait. The client library drops the records of aborted transactions, from a list the broker sends, and nothing is erased from the log.

**The price.** An open transaction holds back every `read_committed` reader of that partition, because records come in log order. A reader of some partitions sees part of the transaction.

## 9. Queues for Kafka: share groups
{: #queues }

Consumer groups give ordered streams. Share groups, production-ready since Kafka 4.2, give a work queue on the same topics.
{: .kd-lead }

### Share groups break the one-consumer-per-partition rule
{: #share }

**The problem.** Consumer groups fit job queues badly. Parallel work is capped at the number of partitions. One slow record blocks everything behind it in its partition (**head-of-line blocking**). A bookmark cannot acknowledge one record.

![Left: a consumer group with three partitions and five consumers: each partition has one owner, two consumers sit idle. Right: a share group on the same topic: all five consumers fetch records from any partition, each record is locked to one consumer and acknowledged individually. Is a share group faster? Not per record. It helps when jobs take long or uneven times, because more consumers than partitions can work and one slow record blocks nobody. Each record costs more: the broker tracks every in-flight record (up to 2,000 per partition), the consumer acknowledges each one, and the share coordinator stores that state in an internal topic. Analytics stays on consumer groups: it reads large volumes in order and per key, and a stream engine stores one offset per partition as its checkpoint.](/images/kafka/38-consumer-vs-share.webp){: .light }
![Left: a consumer group with three partitions and five consumers: each partition has one owner, two consumers sit idle. Right: a share group on the same topic: all five consumers fetch records from any partition, each record is locked to one consumer and acknowledged individually. Is a share group faster? Not per record. It helps when jobs take long or uneven times, because more consumers than partitions can work and one slow record blocks nobody. Each record costs more: the broker tracks every in-flight record (up to 2,000 per partition), the consumer acknowledges each one, and the share coordinator stores that state in an internal topic. Analytics stays on consumer groups: it reads large volumes in order and per key, and a stream engine stores one offset per partition as its checkpoint.](/images/kafka/38-consumer-vs-share-dark.webp){: .dark }
*Figure 38. Consumer group versus share group.*
{: #fig-consumer-vs-share .figure }

**The choice.** In a **share group**, all consumers take records from all partitions (right of [Figure 38](#fig-consumer-vs-share))<sup>[\[33\]](#ref-kip-932)</sup>. Each record is locked by one consumer at a time and acknowledged on its own: one line, many tills.

**The price is order.** Records handed to different consumers finish in any order. A share group is not faster per record:

- **It wins with slow, uneven, independent jobs**, such as resizing images: no record waits behind a slow one.
- **Each record costs more.** The broker tracks its [state](#share-states), and the consumer acknowledges it.
- **Analytics stays on consumer groups.** Counts, joins and time windows need order per key, and stream engines save their progress as one offset per partition<sup>[\[38\]](#ref-share-preview)[\[39\]](#ref-rel-4-2)</sup>.

### A state, a lock and a delivery count
{: #share-states }

![A share-partition between the start offset 104 and end offset 113. Records are acknowledged, acquired by consumers with a time-limited lock, available for redelivery or archived. Below, the record state machine: a fetch acquires an available record and increments its delivery count; ACCEPT acknowledges it; RELEASE or lock expiry makes it available again while under the delivery limit; REJECT or reaching the limit archives it; RENEW extends the lock.](/images/kafka/39-share-states.webp){: .light }
![A share-partition between the start offset 104 and end offset 113. Records are acknowledged, acquired by consumers with a time-limited lock, available for redelivery or archived. Below, the record state machine: a fetch acquires an available record and increments its delivery count; ACCEPT acknowledges it; RELEASE or lock expiry makes it available again while under the delivery limit; REJECT or reaching the limit archives it; RENEW extends the lock.](/images/kafka/39-share-states-dark.webp){: .dark }
*Figure 39. Share-partition window and record states.*
{: #fig-share-states .figure }

**The choice.** The broker tracks a sliding window of records that are **in flight** ([Figure 39](#fig-share-states)). Each is *Available*, *Acquired* (locked), *Acknowledged* or *Archived* (given up). The consumer answers each record: **ACCEPT** (done), **RELEASE** (give it to somebody else), **REJECT** (nobody can process this) or **RENEW** (still at work). A **share coordinator** stores this state in an internal topic.

**Two safety nets.** A lock expires when its consumer crashes. A **delivery count** archives a “poison” record after 5 deliveries; since Kafka 4.4 it can go to a **dead-letter topic** for inspection<sup>[\[41\]](#ref-rel-4-4)</sup>. Delivery is **at least once**, never exactly once.

## 10. Storage beyond the broker
{: #tiered }

Broker disks are made for the fresh end of the log, not months of history. The old part can live in cheap **object storage**, a cloud file store such as Amazon S3.
{: .kd-lead }

### Tiered storage
{: #tiered-2 }

**The problem.** Long retention meant big broker disks, three copies of everything, and slow moves of partitions between brokers.

![The partition leader keeps recent segments on local disk and its RemoteLogManager copies each rolled segment, with its indexes, producer snapshot and leader-epoch data, once to object storage through the RemoteStorageManager plugin, recording metadata in the \_\_remote\_log\_metadata topic. A consumer reading the tail is served from the page cache; a consumer replaying from offset 0 is served from object storage by a remote-fetch thread pool. A segment is not moved when a retention time ends: it is uploaded as soon as it is sealed and all its records are below the last stable offset. A segment is sealed at 1 GiB or after 7 days (segment.bytes, segment.ms). local.retention.ms and local.retention.bytes decide when the broker deletes its copy, never before the upload; the default -2 means the same as retention.ms. retention.ms and retention.bytes are the total for both tiers; after that the remote copy is deleted too. Since 4.4, remote.copy.lag.ms and remote.copy.lag.bytes can delay the upload; the default 0 uploads at once. Memory: new records go into the page cache and tail consumers read them from there, with zero-copy. Without tiering, a lagging consumer pulls old segments into the page cache and can push the fresh data out. With tiering, remote reads run on a separate pool of 10 threads into a buffer of one fetch size in broker memory, not into the page cache; only remote indexes are cached on local disk (up to 1 GiB) to find the byte position.](/images/kafka/40-tiered-architecture.webp){: .light }
![The partition leader keeps recent segments on local disk and its RemoteLogManager copies each rolled segment, with its indexes, producer snapshot and leader-epoch data, once to object storage through the RemoteStorageManager plugin, recording metadata in the \_\_remote\_log\_metadata topic. A consumer reading the tail is served from the page cache; a consumer replaying from offset 0 is served from object storage by a remote-fetch thread pool. A segment is not moved when a retention time ends: it is uploaded as soon as it is sealed and all its records are below the last stable offset. A segment is sealed at 1 GiB or after 7 days (segment.bytes, segment.ms). local.retention.ms and local.retention.bytes decide when the broker deletes its copy, never before the upload; the default -2 means the same as retention.ms. retention.ms and retention.bytes are the total for both tiers; after that the remote copy is deleted too. Since 4.4, remote.copy.lag.ms and remote.copy.lag.bytes can delay the upload; the default 0 uploads at once. Memory: new records go into the page cache and tail consumers read them from there, with zero-copy. Without tiering, a lagging consumer pulls old segments into the page cache and can push the fresh data out. With tiering, remote reads run on a separate pool of 10 threads into a buffer of one fetch size in broker memory, not into the page cache; only remote indexes are cached on local disk (up to 1 GiB) to find the byte position.](/images/kafka/40-tiered-architecture-dark.webp){: .dark }
*Figure 40. Tiered storage architecture.*
{: #fig-tiered-architecture .figure }

**The choice.** **Tiered storage** splits each partition in two<sup>[\[26\]](#ref-kip-405)[\[11\]](#ref-see-tiered)</sup>: a **local** tier on the broker for recent data, like a desk drawer, and a **remote** tier in object storage for the rest, like the archive room. The leader uploads each sealed segment once, right away ([Figure 40](#fig-tiered-architecture)). A shorter **local retention** time decides when the broker deletes its copy, never before the upload; the total retention covers both tiers. Reads at the fresh end come from memory. A replay of old data comes from object storage: slower, but separate threads and buffers keep fresh data in memory. A new replica copies hours of data, not months<sup>[\[40\]](#ref-rel-4-3)</sup>.

**The price.** Compacted topics are not supported, and Kafka ships no production plug-in for the object store<sup>[\[20\]](#ref-docs-tiered)</sup>.

### The economics
{: #tiered-cost }

<div class="kd-widget" id="w-tiered" data-widget="tiered" data-pagefind-ignore hidden>
<p class="kd-widget-label"><span>Try it</span> Tiered storage cost calculator</p>
<div class="kd-widget-body"><noscript>Change the daily volume, retention and prices to compare local-only with tiered storage.</noscript></div>
</div>

![Monthly steady-state storage cost for 100 GB a day kept two years. As in the source, one copy: SSD only 7,300 dollars, tiered 1,910 dollars. With replication factor 3 on local disks: SSD only 21,900 dollars, tiered 2,510 dollars, because the remote tier stores one copy.](/images/kafka/41-chart-tiered-cost.webp){: .light }
![Monthly steady-state storage cost for 100 GB a day kept two years. As in the source, one copy: SSD only 7,300 dollars, tiered 1,910 dollars. With replication factor 3 on local disks: SSD only 21,900 dollars, tiered 2,510 dollars, because the remote tier stores one copy.](/images/kafka/41-chart-tiered-cost-dark.webp){: .dark }
*Figure 41. Tiered storage cost calculator.*
{: #fig-chart-tiered-cost .figure }

In Orsak’s example (two years of logs, 30 days on SSD), tiering saves 74% of the storage bill with one copy ([Figure 41](#fig-chart-tiered-cost))<sup>[\[11\]](#ref-see-tiered)</sup>. With replication factor 3 it saves 89%, because the remote tier stores **one** copy and leaves durability to the object store.

### Diskless topics
{: #diskless }

**The problem.** Tiered storage still copies fresh data between brokers, and the cloud bills every copy between **availability zones** (the data centres of one region).

![Three architectures across three availability zones. Classic: the leader replicates every byte to followers in other zones and all data lives on broker disks. Tiered: the same replication for recent data, older segments uploaded once to object storage. Diskless, accepted as KIP-1150 in March 2026 and not yet released: brokers write batches directly to object storage, any broker can serve any partition, and Kafka does no replication of its own.](/images/kafka/42-classic-tiered-diskless.webp){: .light }
![Three architectures across three availability zones. Classic: the leader replicates every byte to followers in other zones and all data lives on broker disks. Tiered: the same replication for recent data, older segments uploaded once to object storage. Diskless, accepted as KIP-1150 in March 2026 and not yet released: brokers write batches directly to object storage, any broker can serve any partition, and Kafka does no replication of its own.](/images/kafka/42-classic-tiered-diskless-dark.webp){: .dark }
*Figure 42. Classic, tiered and diskless topics.*
{: #fig-classic-tiered-diskless .figure }

**The choice.** With **diskless topics** (KIP-1150, accepted in March 2026), brokers write batches straight to object storage, and any broker can serve any partition ([Figure 42](#fig-classic-tiered-diskless))<sup>[\[36\]](#ref-kip-1150)[\[51\]](#ref-aiven-1150)</sup>.

**The price.** Produce latency is higher, for a much lower network cost. It is **not yet released** in Kafka 4.4.

## 11. Operating, testing and verifying
{: #operate }

### The metrics that matter
{: #metrics }

| Metric | What it means | Alert when |
| --- | --- | --- |
| `UnderReplicatedPartitions` | partitions whose in-sync replica set is smaller than their replica set | &gt; 0 for more than a few minutes |
| `UnderMinIsrPartitionCount` | partitions refusing `acks=all` writes | &gt; 0 |
| `OfflinePartitionsCount` | partitions with no leader at all | &gt; 0, page someone |
| `ActiveControllerCount` | 1 on the active controller, 0 elsewhere | cluster total ≠ 1 |
| `IsrShrinksPerSec` / `IsrExpandsPerSec` | replicas falling behind and catching up | sustained churn |
| `RequestHandlerAvgIdlePercent` | idle share of the I/O threads | &lt; 0.3 or so: add threads or brokers |
| `NetworkProcessorAvgIdlePercent` | idle share of the network threads | &lt; 0.3 or so |
| `MetadataErrorCount` | errors applying metadata records | &gt; 0 |
| consumer `records-lag-max` | how far the worst partition is behind | growing over minutes |

### Test against a real cluster
{: #testing }

A fake Kafka inside a test cannot show a real leader election. **Strimzi Test Containers** start real clusters from a test<sup>[\[9\]](#ref-see-strimzi)[\[50\]](#ref-strimzi-tc)</sup>: kill a partition leader, and check that no acknowledged record is lost. Kafka ships `kafka-producer-perf-test.sh` and `kafka-consumer-perf-test.sh` for **performance tests** of throughput and latency ([Figure 10](#fig-chart-batch-size))<sup>[\[7\]](#ref-see-perf)</sup>.

### Check the promises of the protocol
{: #verify }

![A loop: drive a three-broker KRaft cluster with load and faults, collect TRACE and DEBUG logs from the partition and replica manager, run an invariant checker over them and report pass or fail for five invariants. Formal models such as TLA+ specifications check every interleaving.](/images/kafka/43-runtime-verification.webp){: .light }
![A loop: drive a three-broker KRaft cluster with load and faults, collect TRACE and DEBUG logs from the partition and replica manager, run an invariant checker over them and report pass or fail for five invariants. Formal models such as TLA+ specifications check every interleaving.](/images/kafka/43-runtime-verification-dark.webp){: .dark }
*Figure 43. Runtime verification of replication invariants.*
{: #fig-runtime-verification .figure }

Orsak’s tests inject faults and check **invariants**, statements that must always be true, from the broker logs ([Figure 43](#fig-runtime-verification))<sup>[\[7\]](#ref-see-perf)</sup>: the high watermark never goes down, and `acks=all` writes are refused below `min.insync.replicas`. Logs show only what occurred. Vanlightly’s formal models (in TLA+) explore *all* sequences of events<sup>[\[49\]](#ref-vanlightly-tla)</sup>.

## 12. Kafka in system design
{: #design }

### When Kafka is (and isn’t) the answer
{: #when }

Kafka has two personalities<sup>[\[12\]](#ref-hello)</sup>. As a **queue**, it separates producers from consumers and absorbs bursts. As a **stream**, it lets many consumers process the same events and replay history.

It fits badly for request/response calls that need an answer in under a millisecond, tiny workloads, complex routing per message, and messages that need no storage<sup>[\[1\]](#ref-see-intro)</sup>.

- **Keep messages small**: about 1 MB at most. Put a large file in object storage and send its address.
- **Broker capacity**, as a rough estimate, not a limit: 1 TB of storage and a million small messages per second.

### Hot partitions
{: #hot }

**The problem.** One busy key overloads one partition, and more partitions do not help<sup>[\[12\]](#ref-hello)</sup>.

![A bar chart of load on six partitions where partition 3 carries a viral key, then four remedies: drop the key for an even spread but no per-key order; salt the key with a suffix to spread it over ten partitions at the cost of merging results; use a compound key such as ad and region; or apply back-pressure to the producer.](/images/kafka/44-hot-partitions.webp){: .light }
![A bar chart of load on six partitions where partition 3 carries a viral key, then four remedies: drop the key for an even spread but no per-key order; salt the key with a suffix to spread it over ten partitions at the cost of merging results; use a compound key such as ad and region; or apply back-pressure to the producer.](/images/kafka/44-hot-partitions-dark.webp){: .dark }
*Figure 44. Hot partitions and four ways to cool them.*
{: #fig-hot-partitions .figure }

1. **Drop the key** ([Figure 44](#fig-hot-partitions)). The spread is even, but the order per key is lost.
2. **Salt the key** with a suffix. The load spreads, but partial results must be added up later.
3. **Use a compound key**, such as ad plus region.
4. **Apply backpressure** with quotas, at the price of delay.

### Retries without blocking the partition
{: #retries }

**The problem.** A consumer that fails on one record can retry and block the partition, or skip and lose it.

![Records flow from the main topic to the consumer; failures are published to a one-minute retry topic, then a ten-minute retry topic, then a dead-letter topic for inspection and replay, so the main partition never blocks. Share groups offer built-in redelivery, a delivery limit and, since 4.4, a dead-letter queue. Who reads the dead-letter topic: no program retries it; an alert fires when it grows, a person or tool finds the cause, and a replay job sends fixed records back to the main topic. One retry step: the consumer produces a copy with headers (attempt count, error, original topic, partition and offset), waits for the acknowledgement, then commits. The retry consumer pauses the partition until timestamp plus delay; one topic per delay keeps records in time order. Kafka has no retry setting for consumer groups; frameworks such as Spring Kafka, Kafka Connect (errors.deadletterqueue.topic.name) and Kafka Streams (errors.dead.letter.queue.topic.name) provide it. Share groups redeliver at once with no delay; after 5 deliveries or a REJECT the broker writes the record to the group's errors.deadletterqueue.topic.name, headers only by default. Price: a retried record leaves the order of its key.](/images/kafka/45-retry-dlq.webp){: .light }
![Records flow from the main topic to the consumer; failures are published to a one-minute retry topic, then a ten-minute retry topic, then a dead-letter topic for inspection and replay, so the main partition never blocks. Share groups offer built-in redelivery, a delivery limit and, since 4.4, a dead-letter queue. Who reads the dead-letter topic: no program retries it; an alert fires when it grows, a person or tool finds the cause, and a replay job sends fixed records back to the main topic. One retry step: the consumer produces a copy with headers (attempt count, error, original topic, partition and offset), waits for the acknowledgement, then commits. The retry consumer pauses the partition until timestamp plus delay; one topic per delay keeps records in time order. Kafka has no retry setting for consumer groups; frameworks such as Spring Kafka, Kafka Connect (errors.deadletterqueue.topic.name) and Kafka Streams (errors.dead.letter.queue.topic.name) provide it. Share groups redeliver at once with no delay; after 5 deliveries or a REJECT the broker writes the record to the group's errors.deadletterqueue.topic.name, headers only by default. Price: a retried record leaves the order of its key.](/images/kafka/45-retry-dlq-dark.webp){: .dark }
*Figure 45. Retry topics and a dead-letter topic.*
{: #fig-retry-dlq .figure }

**The choice.** **Retry topics plus a dead-letter topic**<sup>[\[12\]](#ref-hello)</sup>: the consumer publishes the failed record to a retry topic and moves on ([Figure 45](#fig-retry-dlq)). A retry consumer tries again after a delay. People and tools inspect the last stop, a dead-letter topic. [Share groups](#share-states) have this built in.

### Kafka among its neighbours
{: #compare }

No single system is best<sup>[\[10\]](#ref-see-comparison)</sup>.

| System | Model | Shines at | Watch out for |
| --- | --- | --- | --- |
| **Apache Kafka** | partitioned, replicated log; queues via share groups (4.2+) | high-throughput event streaming, replay, the biggest ecosystem (Connect, Streams) | operating clusters well; cross-region replication with MirrorMaker 2 takes care |
| **Apache Pulsar** | log with serving (brokers) and storage (BookKeeper) separated | multi-tenancy, geo-replication built in | more moving parts, smaller ecosystem |
| **Redpanda** | Kafka-API-compatible broker written in C++, no JVM | lower tail latency, simpler single-binary operations | smaller community; parity with new upstream Kafka features can lag |
| **RabbitMQ** | AMQP broker with exchanges and queues (plus Streams for replay) | flexible routing, per-message acknowledgement, task queues | lower throughput per node for log-style workloads |
| **ActiveMQ** | JMS broker (Classic and Artemis) | enterprise Java, JMS compatibility | older architecture for new streaming designs |
| **Apache Flink** | stream processor, not a broker | stateful real-time analytics with exactly-once | needs Kafka, Pulsar or similar as its source and sink |

## 13. How Kafka got here, and a cheat sheet
{: #reference }

### Fifteen years of Kafka
{: #timeline }

![Milestones from LinkedIn open-sourcing Kafka in 2011, through replication in 0.8, transactions in 0.11, KRaft early access in 2.8 and production in 3.3, tiered storage in 3.6 and 3.9, ZooKeeper removal in 4.0 in March 2025, queues generally available in 4.2 in February 2026, the acceptance of diskless topics in March 2026 and dead-letter queues for share groups in 4.4 in October 2026. Green dots mark the two largest changes of the 4.x line: 4.0 removed ZooKeeper and made the new consumer rebalance protocol GA; 4.2 made queues (share groups) GA. Other dots are the other milestones.](/images/kafka/46-timeline.webp){: .light }
![Milestones from LinkedIn open-sourcing Kafka in 2011, through replication in 0.8, transactions in 0.11, KRaft early access in 2.8 and production in 3.3, tiered storage in 3.6 and 3.9, ZooKeeper removal in 4.0 in March 2025, queues generally available in 4.2 in February 2026, the acceptance of diskless topics in March 2026 and dead-letter queues for share groups in 4.4 in October 2026. Green dots mark the two largest changes of the 4.x line: 4.0 removed ZooKeeper and made the new consumer rebalance protocol GA; 4.2 made queues (share groups) GA. Other dots are the other milestones.](/images/kafka/46-timeline-dark.webp){: .dark }
*Figure 46. Apache Kafka milestones, 2011 to 2026.*
{: #fig-timeline .figure }

[Figure 46](#fig-timeline) shows one direction: almost every recent release moved work out of an external system (ZooKeeper), out of the client libraries (KIP-848, share groups), or off expensive disks (tiered, diskless). The original idea, a replicated log that only grows at the end, has not changed<sup>[\[42\]](#ref-kafka-paper)[\[43\]](#ref-kreps-log)</sup>.

### Defaults worth knowing
{: #defaults }

The values are the Kafka 4.4 defaults<sup>[\[21\]](#ref-docs-producer-configs)[\[22\]](#ref-docs-consumer-configs)[\[23\]](#ref-docs-broker-configs)[\[24\]](#ref-docs-topic-configs)</sup>; [Figure 26](#fig-broker-lifecycle) shows which need a restart.

| Setting | Default | Where | Notes |
| --- | --- | --- | --- |
| `acks` | all | producer | since 3.0 |
| `enable.idempotence` | true | producer | needs acks=all, max.in.flight ≤ 5 |
| `batch.size` / `linger.ms` | 16384 / 5 | producer | linger was 0 before 4.0 |
| `delivery.timeout.ms` | 120000 | producer | total budget per send |
| `transaction.timeout.ms` | 60000 | producer | coordinator aborts after this |
| `group.protocol` | classic | consumer | `consumer` = KIP-848 |
| `session.timeout.ms` / `heartbeat.interval.ms` | 45000 / 3000 | consumer | classic protocol only |
| `max.poll.interval.ms` / `max.poll.records` | 300000 / 500 | consumer | processing-loop liveness |
| `fetch.min.bytes` / `fetch.max.wait.ms` | 1 / 500 | consumer | long poll |
| `auto.offset.reset` / `enable.auto.commit` | latest / true | consumer |  |
| `isolation.level` | read\_uncommitted | consumer | read\_committed stops at the LSO |
| `num.network.threads` / `num.io.threads` | 3 / 8 | broker | request pipeline |
| `default.replication.factor` / `min.insync.replicas` | 1 / 1 | broker | set 3 / 2 in production |
| `replica.lag.time.max.ms` | 30000 | broker | lag before a follower leaves the in-sync set |
| `unclean.leader.election.enable` | false | broker/topic | availability vs data loss |
| `broker.heartbeat.interval.ms` / `broker.session.timeout.ms` | 2000 / 9000 | broker | KRaft liveness |
| `controller.quorum.fetch.timeout.ms` / `…election.timeout.ms` | 2000 / 1000 | controller | Raft timing |
| `offsets.topic.num.partitions` | 50 | broker | coordinator hashing |
| `retention.ms` / `retention.bytes` | 7 days / unlimited | topic | delete policy |
| `segment.bytes` / `segment.ms` | 1 GiB / 7 days | topic | roll triggers |
| `index.interval.bytes` | 4096 | topic | sparse index spacing |
| `min.cleanable.dirty.ratio` / `delete.retention.ms` | 0.5 / 1 day | topic | compaction |
| `flush.messages` / `flush.ms` | never / never | topic | durability via replication |
| `local.retention.ms` | -2 (use retention.ms) | topic | tiered storage |
| `group.share.record.lock.duration.ms` | 30000 | broker | share-group locks |
| `group.share.delivery.count.limit` | 5 | broker | share-group retries |

## References
{: #sources }

Every source this post draws on, grouped by kind. Bracketed numbers in the text point here.
{: .kd-lead }

#### Source posts

1. {: #ref-see-intro }Maros Orsak, “Apache Kafka: WHAT, WHY, and HOW”, Just a Blog, Oct 2025. [see-quick.github.io/posts/apache-kafka-introduction](https://see-quick.github.io/posts/apache-kafka-introduction/)
2. {: #ref-see-broker }Maros Orsak, “Kafka Internals #1: Broker Request Processing Flow”, Oct 2025. [see-quick.github.io/posts/kafka-internals-broker-request-processing](https://see-quick.github.io/posts/kafka-internals-broker-request-processing/)
3. {: #ref-see-storage }Maros Orsak, “Kafka Internals #2: Storage Layer &amp; Log Segments”, Oct 2025. [see-quick.github.io/posts/kafka-internals-storage-layer-and-log-segments](https://see-quick.github.io/posts/kafka-internals-storage-layer-and-log-segments/)
4. {: #ref-see-replication }Maros Orsak, “Kafka Internals #3: Replication Protocol &amp; In-Sync Replicas Management”, Oct 2025. [see-quick.github.io/posts/kafka-internals-replication-protocol](https://see-quick.github.io/posts/kafka-internals-replication-protocol/)
5. {: #ref-see-groups-internals }Maros Orsak, “Kafka Internals #4: Consumer Groups &amp; Coordination Protocol”, Oct 2025. [see-quick.github.io/posts/kafka-internals-consumer-groups-coordination](https://see-quick.github.io/posts/kafka-internals-consumer-groups-coordination/)
6. {: #ref-see-kraft }Maros Orsak, “Kafka Internals #5: KRaft – The Controller Architecture”, Nov 2025. [see-quick.github.io/posts/kafka-internals-kraft-controller-architecture](https://see-quick.github.io/posts/kafka-internals-kraft-controller-architecture/)
7. {: #ref-see-perf }Maros Orsak, “Kafka Practical: Performance Testing &amp; Runtime Verification Through Logs”, Oct 2025. [see-quick.github.io/posts/kafka-practical-performance-testing-and-runtime-verification](https://see-quick.github.io/posts/kafka-practical-performance-testing-and-runtime-verification/)
8. {: #ref-see-groups-practical }Maros Orsak, “Kafka Practical: Consumer Groups”, Oct 2025. [see-quick.github.io/posts/kafka-practical-consumer-groups](https://see-quick.github.io/posts/kafka-practical-consumer-groups/)
9. {: #ref-see-strimzi }Maros Orsak, “Kafka Practical: Testing with Strimzi Test Containers”, Oct 2025. [see-quick.github.io/posts/kafka-practical-strimzi-test-containers](https://see-quick.github.io/posts/kafka-practical-strimzi-test-containers/)
10. {: #ref-see-comparison }Maros Orsak, “Messaging Systems Comparison”, Nov 2025. [see-quick.github.io/posts/messaging-systems-comparison](https://see-quick.github.io/posts/messaging-systems-comparison/)
11. {: #ref-see-tiered }Maros Orsak, “Scaling Horizons: Embracing Tiered Storage in Apache Kafka for Optimal Efficiency and Cost Savings”, Feb 2024. [see-quick.github.io/posts/kafka-tiered-storage](https://see-quick.github.io/posts/kafka-tiered-storage/)
12. {: #ref-hello }Hello Interview, “Kafka Deep Dive” (system design). [www.hellointerview.com/learn/system-design/deep-dives/kafka](https://www.hellointerview.com/learn/system-design/deep-dives/kafka)

#### Apache Kafka documentation (4.4)

{: start="13" }
13. {: #ref-docs-design }Design. [kafka.apache.org/44/design/design](https://kafka.apache.org/44/design/design/)
14. {: #ref-docs-msgformat }Implementation: Message Format. [kafka.apache.org/44/implementation/message-format](https://kafka.apache.org/44/implementation/message-format/)
15. {: #ref-docs-log }Implementation: Log. [kafka.apache.org/44/implementation/log](https://kafka.apache.org/44/implementation/log/)
16. {: #ref-docs-kraft }Operations: KRaft. [kafka.apache.org/44/operations/kraft](https://kafka.apache.org/44/operations/kraft/)
17. {: #ref-docs-crp }Operations: Consumer Rebalance Protocol. [kafka.apache.org/44/operations/consumer-rebalance-protocol](https://kafka.apache.org/44/operations/consumer-rebalance-protocol/)
18. {: #ref-docs-txn }Operations: Transaction Protocol. [kafka.apache.org/44/operations/transaction-protocol](https://kafka.apache.org/44/operations/transaction-protocol/)
19. {: #ref-docs-elr }Operations: Eligible Leader Replicas. [kafka.apache.org/44/operations/eligible-leader-replicas](https://kafka.apache.org/44/operations/eligible-leader-replicas/)
20. {: #ref-docs-tiered }Operations: Tiered Storage. [kafka.apache.org/44/operations/tiered-storage](https://kafka.apache.org/44/operations/tiered-storage/)
21. {: #ref-docs-producer-configs }Configuration: Producer Configs. [kafka.apache.org/44/configuration/producer-configs](https://kafka.apache.org/44/configuration/producer-configs/)
22. {: #ref-docs-consumer-configs }Configuration: Consumer and Share Consumer Configs. [kafka.apache.org/44/configuration/consumer-configs](https://kafka.apache.org/44/configuration/consumer-configs/)
23. {: #ref-docs-broker-configs }Configuration: Broker Configs. [kafka.apache.org/44/configuration/broker-configs](https://kafka.apache.org/44/configuration/broker-configs/)
24. {: #ref-docs-topic-configs }Configuration: Topic Configs. [kafka.apache.org/44/configuration/topic-configs](https://kafka.apache.org/44/configuration/topic-configs/)

#### Kafka Improvement Proposals

{: start="25" }
25. {: #ref-kip-101 }KIP-101: Alter Replication Protocol to use Leader Epoch rather than High Watermark for Truncation. [cwiki.apache.org/confluence/spaces/KAFKA/pages/67634337/KIP-101+-+Alter+Replication+Protocol+to+use+Leader+Epoch+rather+than+High+Watermark+for+Truncation](https://cwiki.apache.org/confluence/spaces/KAFKA/pages/67634337/KIP-101+-+Alter+Replication+Protocol+to+use+Leader+Epoch+rather+than+High+Watermark+for+Truncation)
26. {: #ref-kip-405 }KIP-405: Kafka Tiered Storage. [cwiki.apache.org/confluence/spaces/KAFKA/pages/97554472/KIP-405+Kafka+Tiered+Storage](https://cwiki.apache.org/confluence/spaces/KAFKA/pages/97554472/KIP-405+Kafka+Tiered+Storage)
27. {: #ref-kip-429 }KIP-429: Kafka Consumer Incremental Rebalance Protocol. [cwiki.apache.org/confluence/spaces/KAFKA/pages/103090108/KIP-429+Kafka+Consumer+Incremental+Rebalance+Protocol](https://cwiki.apache.org/confluence/spaces/KAFKA/pages/103090108/KIP-429+Kafka+Consumer+Incremental+Rebalance+Protocol)
28. {: #ref-kip-497 }KIP-497: Add inter-broker API to alter ISR. [cwiki.apache.org/confluence/spaces/KAFKA/pages/120722411/KIP-497+Add+inter-broker+API+to+alter+ISR](https://cwiki.apache.org/confluence/spaces/KAFKA/pages/120722411/KIP-497+Add+inter-broker+API+to+alter+ISR)
29. {: #ref-kip-500 }KIP-500: Replace ZooKeeper with a Self-Managed Metadata Quorum. [cwiki.apache.org/confluence/spaces/KAFKA/pages/123898922/KIP-500+Replace+ZooKeeper+with+a+Self-Managed+Metadata+Quorum](https://cwiki.apache.org/confluence/spaces/KAFKA/pages/123898922/KIP-500+Replace+ZooKeeper+with+a+Self-Managed+Metadata+Quorum)
30. {: #ref-kip-595 }KIP-595: A Raft Protocol for the Metadata Quorum. [cwiki.apache.org/confluence/spaces/KAFKA/pages/148647470/KIP-595+A+Raft+Protocol+for+the+Metadata+Quorum](https://cwiki.apache.org/confluence/spaces/KAFKA/pages/148647470/KIP-595+A+Raft+Protocol+for+the+Metadata+Quorum)
31. {: #ref-kip-794 }KIP-794: Strictly Uniform Sticky Partitioner. [cwiki.apache.org/confluence/spaces/KAFKA/pages/191336857/KIP-794+Strictly+Uniform+Sticky+Partitioner](https://cwiki.apache.org/confluence/spaces/KAFKA/pages/191336857/KIP-794+Strictly+Uniform+Sticky+Partitioner)
32. {: #ref-kip-848 }KIP-848: The Next Generation of the Consumer Rebalance Protocol. [cwiki.apache.org/confluence/spaces/KAFKA/pages/217387038/KIP-848+The+Next+Generation+of+the+Consumer+Rebalance+Protocol](https://cwiki.apache.org/confluence/spaces/KAFKA/pages/217387038/KIP-848+The+Next+Generation+of+the+Consumer+Rebalance+Protocol)
33. {: #ref-kip-932 }KIP-932: Queues for Kafka. [cwiki.apache.org/confluence/spaces/KAFKA/pages/255070434/KIP-932+Queues+for+Kafka](https://cwiki.apache.org/confluence/spaces/KAFKA/pages/255070434/KIP-932+Queues+for+Kafka)
34. {: #ref-kip-966 }KIP-966: Eligible Leader Replicas. [cwiki.apache.org/confluence/spaces/KAFKA/pages/263426970/KIP-966+Eligible+Leader+Replicas](https://cwiki.apache.org/confluence/spaces/KAFKA/pages/263426970/KIP-966+Eligible+Leader+Replicas)
35. {: #ref-kip-996 }KIP-996: Pre-Vote. [cwiki.apache.org/confluence/spaces/KAFKA/pages/272927537/KIP-996+Pre-Vote](https://cwiki.apache.org/confluence/spaces/KAFKA/pages/272927537/KIP-996+Pre-Vote)
36. {: #ref-kip-1150 }KIP-1150: Diskless Topics. [cwiki.apache.org/confluence/spaces/KAFKA/pages/345377898/KIP-1150+Diskless+Topics](https://cwiki.apache.org/confluence/spaces/KAFKA/pages/345377898/KIP-1150+Diskless+Topics)

#### Release notes and announcements

{: start="37" }
37. {: #ref-rel-4-0 }Apache Kafka 4.0.0 release announcement, Mar 2025. [kafka.apache.org/blog/2025/03/18/apache-kafka-4.0.0-release-announcement](https://kafka.apache.org/blog/2025/03/18/apache-kafka-4.0.0-release-announcement/)
38. {: #ref-share-preview }Queues for Kafka (KIP-932): Preview Release Notes (Kafka 4.1). [cwiki.apache.org/confluence/spaces/KAFKA/pages/364349960/Queues+for+Kafka+KIP-932+-+Preview+Release+Notes](https://cwiki.apache.org/confluence/spaces/KAFKA/pages/364349960/Queues+for+Kafka+KIP-932+-+Preview+Release+Notes)
39. {: #ref-rel-4-2 }Apache Kafka 4.2.0 release announcement, Feb 2026. [kafka.apache.org/blog/2026/02/17/apache-kafka-4.2.0-release-announcement](https://kafka.apache.org/blog/2026/02/17/apache-kafka-4.2.0-release-announcement/)
40. {: #ref-rel-4-3 }Apache Kafka 4.3.0 release announcement, May 2026. [kafka.apache.org/blog/2026/05/22/apache-kafka-4.3.0-release-announcement](https://kafka.apache.org/blog/2026/05/22/apache-kafka-4.3.0-release-announcement/)
41. {: #ref-rel-4-4 }Apache Kafka 4.4.0 release announcement, Oct 2026. [kafka.apache.org/blog/2026/10/22/apache-kafka-4.4.0-release-announcement](https://kafka.apache.org/blog/2026/10/22/apache-kafka-4.4.0-release-announcement/)

#### Papers and deep dives

{: start="42" }
42. {: #ref-kafka-paper }Jay Kreps, Neha Narkhede, Jun Rao, “Kafka: a Distributed Messaging System for Log Processing”, NetDB 2011. [notes.stephenholiday.com/Kafka.pdf](https://notes.stephenholiday.com/Kafka.pdf)
43. {: #ref-kreps-log }Jay Kreps, “The Log: What every software engineer should know about real-time data’s unifying abstraction”, LinkedIn Engineering, 2013. [linkedin.com/blog/engineering/distributed-systems/log-what-every-software-engineer-should-know-about-real-time-datas-unifying](https://www.linkedin.com/blog/engineering/distributed-systems/log-what-every-software-engineer-should-know-about-real-time-datas-unifying)
44. {: #ref-confluent-purgatory }Yasuhiro Matsuda, “Apache Kafka, Purgatory, and Hierarchical Timing Wheels”, Confluent, 2015. [www.confluent.io/blog/apache-kafka-purgatory-hierarchical-timing-wheels](https://www.confluent.io/blog/apache-kafka-purgatory-hierarchical-timing-wheels/)
45. {: #ref-confluent-txn }Apurva Mehta and Jason Gustafson, “Transactions in Apache Kafka”, Confluent, 2017. [www.confluent.io/blog/transactions-apache-kafka](https://www.confluent.io/blog/transactions-apache-kafka/)
46. {: #ref-confluent-kraft }Ben Stopford and Ismael Juma, “Apache Kafka Made Simple: A First Glimpse of a Kafka Without ZooKeeper”, Confluent, Mar 2021 (archived copy; the original URL now redirects elsewhere). [web.archive.org/web/20250118040129/https://www.confluent.io/blog/kafka-without-zookeeper-a-sneak-peek/](https://web.archive.org/web/20250118040129/https://www.confluent.io/blog/kafka-without-zookeeper-a-sneak-peek/)
47. {: #ref-vanlightly-fsync }Jack Vanlightly, “Why Apache Kafka doesn’t need fsync to be safe”, 2023. [jack-vanlightly.com/blog/2023/4/24/why-apache-kafka-doesnt-need-fsync-to-be-safe](https://jack-vanlightly.com/blog/2023/4/24/why-apache-kafka-doesnt-need-fsync-to-be-safe)
48. {: #ref-vanlightly-kip966 }Jack Vanlightly, “Kafka KIP-966: Fixing the Last Replica Standing issue”, 2023. [jack-vanlightly.com/blog/2023/8/17/kafka-kip-966-fixing-the-last-replica-standing-issue](https://jack-vanlightly.com/blog/2023/8/17/kafka-kip-966-fixing-the-last-replica-standing-issue)
49. {: #ref-vanlightly-tla }Jack Vanlightly, kafka-tlaplus: TLA+ specifications of Kafka replication and KRaft. [github.com/Vanlightly/kafka-tlaplus](https://github.com/Vanlightly/kafka-tlaplus)
50. {: #ref-strimzi-tc }Strimzi Test Container (GitHub). [github.com/strimzi/test-container](https://github.com/strimzi/test-container)
51. {: #ref-aiven-1150 }Josep Prat, “KIP-1150 Accepted, and the Road Ahead”, Aiven, Mar 2026. [aiven.io/blog/kip-1150-accepted-and-the-road-ahead](https://aiven.io/blog/kip-1150-accepted-and-the-road-ahead)

<script src="{{ '/assets/js/kafka-drawn.js' | relative_url }}?v={{ site.time | date: '%s' }}" defer></script>
