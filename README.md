Transfer Pattern Journey Planner for Lin
========================================

Implementation of Hannah Bast's [transfer pattern journey planner](https://ad.informatik.uni-freiburg.de/files/transferpatterns.pdf) in [Lin](https://github.com/Lin-Language/Lin), a port of [transfer-pattern-planner](https://github.com/planarnetwork/transfer-pattern-planner) 3.3.0. Transfer patterns are generated in a pre-processing step, which `src/cli/transfer-patterns.lin` does.

In addition to the algorithm described in the paper this implementation:
 - Checks calendars to ensure services are running on the specified day
 - Origins and destinations may be a set of stations
 - Interchange time at each station is applied
 - Pickup / set down marker of stop times are obeyed
 - Overtaken trains are removed
 - Footpaths from `transfers.txt` can be used
 - Journeys are planned between stations, and the platforms are retained for display
 - A vehicle that carries on as another service is planned as one trip rather than a change

## Usage

Needs Lin 2.1.0 or later. It will work with any well formed GTFS data set whose station codes are three characters.

Add the package to `lin-package.json` and run `scripts/packages.sh install`, then import the modules from `lin_modules/transfer-pattern-planner-lin/src`.

Reading the feed is [gtfs-lin](https://github.com/planarnetwork/gtfs-lin)'s job. Scanning one to find patterns is [raptor-lin](https://github.com/planarnetwork/raptor-lin)'s, or [connection-scan-algorithm-lin](https://github.com/planarnetwork/connection-scan-algorithm-lin)'s, and both are only reached from `src/generate`.

### Stations and platforms

A transfer pattern names the stations a journey calls at, so the feed is resolved to stations before it is indexed. A stop that gives a `parent_station` is read as belonging to it, and a station is named by its `stop_code` where it has one - that is the code patterns are stored against. `gtfs["stations"]` maps every feed stop id to the station it belongs to.

The stop times themselves are left as the feed published them, so a leg between two stations still says which platform it uses at each end, and a call the vehicle only passes through is not somewhere a journey can start or end.

### Transfer patterns

The patterns come from a file, which is written once for a feed and a date:

```
lin build src/cli/transfer-patterns.lin -o transfer-patterns
./transfer-patterns gtfs.zip 2026-12-17 transfer-patterns.gz
```

That plans a whole day from every station in the feed, on threads that read one frozen timetable. `WORKERS` sets how many threads to use, and defaults to two fewer than the machine has cores.

The date can also be a list, `2026-12-17,2026-12-19`, or a range, `2026-12-17..2026-12-23`. The feed is read once and each date gets a file of its own, named `transfer-patterns-2026-12-17.gz` and so on.

Raptor finds them by default. `--algorithm=csa` uses the connection scan algorithm instead:

```
./transfer-patterns gtfs.zip 2026-12-17 transfer-patterns.gz --algorithm=csa
```

Each line of the file is one pattern: the stations it calls at, three characters each, with nothing between them. The two ends are written in alphabetical order, so a pattern appears once for both directions of travel. Sorting puts patterns that begin the same way together, so a line only records how many leading stations it takes from the line above and what follows it:

```
0LSTNRW
2CBGNRW           <- LST, then CBG NRW
3ELYNRW           <- LST CBG, then ELY NRW
```

The file is gzip, in the same format as the original writes when its output ends `.gz`, so each reads the other's files. Lin has no brotli, so a brotli file is refused.

### Depart after query

```lin
import { loadGtfs } from "../lin_modules/transfer-pattern-planner-lin/src/gtfs/gtfs-loader"
import { createStopTable } from "../lin_modules/transfer-pattern-planner-lin/src/gtfs/stop-table"
import { createPatternLoader, load } from "../lin_modules/transfer-pattern-planner-lin/src/pattern/format/pattern-loader"
import { toTransferPatternRepository } from "../lin_modules/transfer-pattern-planner-lin/src/pattern/repository/transfer-tree-repository"
import { createDepartAfterQuery, plan } from "../lin_modules/transfer-pattern-planner-lin/src/query/depart-after-query"

// one table of stations for the two of them, added to by whichever reaches a station first
val stops = createStopTable()
val gtfs = loadGtfs("gtfs.zip", stops)
val patterns = createPatternLoader(stops).load("transfer-patterns.gz")
val query = createDepartAfterQuery(gtfs, patterns.toTransferPatternRepository())
val journeys = query.plan(["NRW"], ["LST"], date, 9 * 60 * 60)
```

`loadGtfs`, `load` and `plan` each return an Error where they fail, which is left out above.

`src/container.lin` does the same from the paths the environment names:

```
GTFS=/path/to/gtfs.zip
TRANSFER_PATTERNS=/path/to/transfer-patterns.gz
```

### Reading a station at a time

The patterns can also be written a file per station:

```
lin build src/cli/pattern-files.lin -o pattern-files
./pattern-files transfer-patterns.gz ./stations
```

That writes `./stations/NRW.gz` and so on, each holding every pattern that touches that station. `createLazyTransferTreeRepository(createDirectoryPatternProvider("./stations"), stops)` reads a station when a query first asks for it, and keeps a hundred of them.

## Performance

The GB rail feed of 17 December 2026, the patterns of the 30 stations the queries start from on 12 January 2027, and the 24 queries of raptor's `test/performance.ts` on three dates at four times, with and without the filter. An AMD Threadripper 9980X (64 cores) shared with other work, Node 26.15.1. The generation figures are Lin 2.1.0, the best run of each figure, at a load of 2 to 4; totals are wall clock.

| generation | transfer-pattern-planner | this port | transfer-pattern-planner | this port |
|---|---|---|---|---|
| | 1 thread | 1 thread | 8 threads | 8 threads |
| csa: load and prepare | 3.0s | 1.3s | 2.9s | 1.3s |
| csa: plan 30 stations | 20.6s | 17.7s | 3.0s | 2.6s |
| csa: merge 514,794 patterns | 0.62s | 0.33s | 0.66s | 0.33s |
| csa: total | 24.3s | 19.4s | 6.8s | 4.2s |
| csa: peak memory | 0.76GB | 0.49GB | 1.14GB | 0.49GB |
| raptor: load and prepare | 2.8s | 1.2s | 2.7s | 1.3s |
| raptor: plan 30 stations | 24.7s | 21.7s | 5.5s | 4.3s |
| raptor: merge 500,233 patterns | 0.65s | 0.31s | 0.66s | 0.32s |
| raptor: total | 28.3s | 23.3s | 9.2s | 6.0s |
| raptor: peak memory | 0.68GB | 0.34GB | 1.82GB | 0.34GB |

The whole feed of 17 December 2026, 3,034 stations, on 64 threads of the same machine, the best run of each with other work running:

| whole feed | patterns | plan | merge | total | peak memory |
|---|---|---|---|---|---|
| raptor | 35,340,055 | 19s | 2.7s | 23s | 1.6GB |
| csa | 36,939,261 | 17s | 2.6s | 20s | 1.6GB |

Several dates share the load of the feed: Raptor took 62s for three.

| queries | transfer-pattern-planner | this port |
|---|---|---|
| read the feed | 3.1s | 1.6s |
| read the patterns | 116ms | 45ms |
| 576 plans | 282ms | 204ms |

The query figures are Lin after 2.1.0, the best of seven runs of `test/compare/journeys.lin` and `journeys.mjs`, at a load of 29 to 41, so they are provisional. Each time covers only its own step. The 576 plans keep every journey and write them after the timer stops, and the feed is still held when the time is taken, so releasing it is not counted.

This port finds the same patterns as the original, by either algorithm, and the same journeys: 100,362 from the raptor patterns and 94,949 from the connection scan's, each program reading the file the other wrote.

## Differences from the original

- Classes are records, and their methods functions that take the record first. `new X(...)` is `createX(...)`.
- Brotli is not supported: patterns are gzip or plain.
- Left out: `UrlPatternProvider` and `PatternLoader.loadFromUrl` (Lin's HTTP client returns text, not bytes), the browser sources, `PlannerClient`, `PlannerHost` and their protocol, and `readSharedTimetable`: the threads read one frozen timetable of the date.
- `Container` reads the feed and then the patterns, since both add to one table of stations.
- A query's date is a `std/datetime` `Date`, and queries return an Error where the original throws.

## Development

```
scripts/packages.sh install
lin test src
lin fmt --check src test
```

`test/compare` checks the port against the original over a real feed.

## License

This software is licensed under [GNU GPLv3](https://www.gnu.org/licenses/gpl-3.0.en.html).
