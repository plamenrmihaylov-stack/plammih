# Redis-oriented performance engineering portfolio

## Scope and evidence

This is an engineering approach for Redis-backed and distributed systems. The current DuneSub repository does **not** contain a Redis client, Redis deployment, or live Redis benchmark. No throughput or latency result is claimed.

## Workload-first design

1. Define request mix, payload size, key cardinality, hot-key distribution, burst profile and concurrency.
2. Establish SLOs for throughput, p50/p95/p99 latency, error rate, saturation and recovery time.
3. Select structures against operations: strings, hashes, sets, sorted sets or streams.
4. Choose cache-aside or write-through deliberately; document consistency and write amplification.
5. Define TTL, invalidation, negative caching, stampede prevention and eviction policy.

## Test matrix

| Scenario | Measurements | Analysis |
|---|---|---|
| Warm cache | p95/p99, hit ratio | Steady-state latency |
| Cold cache | origin load, miss burst | Backend amplification |
| Concurrency ramp | throughput, tail latency | Saturation and queueing |
| Hot key | key skew, CPU | Contention and partitioning |
| Large values | memory, network bytes | Serialization and bandwidth |
| Failover | errors, recovery time | Reconnect and degraded mode |
| Eviction pressure | evictions, fragmentation | Capacity and policy |

## Engineering controls

- Bound connection pools and request timeouts.
- Use bounded retries with jitter; do not retry non-idempotent operations blindly.
- Prevent cache stampedes with request coalescing, bounded leases or probabilistic early refresh.
- Monitor memory, evictions, rejected connections, command latency, replication lag and persistence health.
- Test consistency and failover semantics, not just peak requests per second.

## Interview narrative

Explain baseline, workload model, selected data structure, invalidation contract, realistic load profile, p99 findings, bottleneck, mitigation and post-change comparison. Label synthetic results as synthetic and production measurements as production measurements.
