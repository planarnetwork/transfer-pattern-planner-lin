Comparison with transfer-pattern-planner
========================================

`generate.mjs` and `generate.lin` find the patterns of the same stations, those the queries start
from, with the original and with the port, by either algorithm. The merged files are gzip, front
coded and sorted, so two that hold the same patterns decompress to the same bytes. The connection
scan's do. Raptor's do not, since the port searches with range Raptor and finds fewer: the README
says which.

`journeys.mjs` and `journeys.lin` plan the queries of raptor's `test/performance.ts` from one pattern
file, on three dates at four times, with and without the multiple criteria filter, and write every
journey, leg, stop and time in one form.

`node_modules` is one holding `transfer-pattern-planner@3.3.0`.

```
export LIN_LINKER=system
lin build generate.lin -o generate
lin build journeys.lin -o journeys

node generate.mjs node_modules gtfs.zip 2027-01-12 raptor 8 original.gz
./generate gtfs.zip 2027-01-12 raptor 8 port.gz
cmp <(gunzip -c original.gz) <(gunzip -c port.gz)

node journeys.mjs node_modules gtfs.zip original.gz > original.txt
./journeys gtfs.zip original.gz > port.txt
cmp original.txt port.txt
```

Before a release
----------------

`query-times.lin` plans the same queries from one pattern file and writes nothing but their times.
Run it, and the generation above, on the last release and on the change, and compare both the times
and the instructions. Anything over 2% up needs a reason.

```
lin build query-times.lin -o query-times
./query-times gtfs.zip original.gz
LIN_NO_AVX512=1 lin build query-times.lin -o query-counts
valgrind --tool=callgrind ./query-counts gtfs.zip original.gz
```
