Transfer Pattern Journey Planner for Lin
========================================

Implementation of Hannah Bast's [transfer pattern journey planner](https://ad.informatik.uni-freiburg.de/files/transferpatterns.pdf) in [Lin](https://github.com/Lin-Language/Lin), a port of [transfer-pattern-planner](https://github.com/planarnetwork/transfer-pattern-planner) 3.3.0. Transfer patterns are generated in a pre-processing step, which `src/cli/transfer-patterns.lin` does.

In addition to the algorithm described in the paper this implementation:
 - Checks calendars to ensure services are running on the specified day
 - Origins and destinations may be [sets of stations](#sets-of-stations)
 - Interchange time at each station is applied
 - Pickup / set down marker of stop times are obeyed
 - Overtaken trains are removed
 - Footpaths from `transfers.txt` can be used
 - Journeys are planned between stations, and the platforms are retained for display
 - A vehicle that carries on as another service is planned as one trip rather than a change

## Usage

Needs Lin 2.1.1 or later. It will work with any well formed GTFS data set whose station codes are three characters.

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

That plans a whole day from every station in the feed, on threads that read one frozen timetable. `WORKERS` sets how many threads to use, and defaults to two fewer than the machine runs at once. On a machine with two threads to a core, one worker for each physical core takes almost the same time for far less CPU. On a 64 core machine, `WORKERS=64` against 126 took 8.4s against 7.9s for one date, using 337s of CPU against 578s, and 17s against 16s for three dates combined, using 789s against 1,394s.

Each date's file is merged as soon as the date has been planned, while later dates are still being planned. A combined file is merged once they all have been.

The date can also be a list, `2026-12-17,2026-12-19`, or a range, `2026-12-17..2026-12-23`. The feed is read once and each date gets a file of its own, named `transfer-patterns-2026-12-17.gz` and so on. With `--combine` they share one file, which holds each pattern of any of the dates once.

**Give it a weekday, a Saturday and a Sunday**, combined, if the file is to plan more than one day:

```
./transfer-patterns gtfs.zip 2026-12-17,2026-12-19,2026-12-20 transfer-patterns.gz --combine
```

The trains of a weekend take routes a weekday's patterns do not have, and with Raptor's patterns that matters more, for the reasons below.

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

### Which patterns a file holds

With the connection scan algorithm the patterns are the original's, where it uses a connection-scan-algorithm which finds the best journeys to any station of a group ([planarnetwork/connection-scan-algorithm#35](https://github.com/planarnetwork/connection-scan-algorithm/pull/35)). With Raptor, the default, there are fewer of them.

The original searches a day from one station by searching from a departure time, then again from a second after the earliest departure it found, and so on, each search knowing nothing of the others. It keeps every journey that was the best way to leave at some time, including ones that a later departure arrives sooner than. This port uses range Raptor: it searches the departures latest first and keeps what each search learnt for the next, so a journey is only found if it beats every journey that leaves later. Planning is several times faster for it, because an earlier search only follows what improves on a later one.

A journey left out therefore has one in its place that leaves no earlier, arrives no later and takes no more legs. Checked from every station of the GB rail feed for Thursday 17, Saturday 19 and Sunday 20 December 2026, this held for every journey the original's search finds, with two qualifications:

- Over half are matched only by an equal journey: the same times and number of legs, by another route. Only one of the equals is found, so a pattern that is as good as another may be missing.
- A journey made wholly on foot has no departure time of its own. A few (8, 114 and 216 on the three days) are matched only by a walk found for another time of day, which is open at this one and takes no longer.

That holds for the day the file was generated for. Planning another day from it can lose journeys that have nothing as good, with either search. Here are the journeys lost that way by the 24 queries of raptor's `test/performance.ts`, at four times on 14, 16, 17 and 25 January, 6 and 14 February and 12 March 2027, against the file the original's search writes for Thursday 14, Saturday 16 and Sunday 17 January combined:

| file generated | patterns | size | journeys lost of 11,896 |
|---|---|---|---|
| the original's search, one day | 35,420,378 | 64MB | 1,197 |
| range Raptor, one day | 31,342,801 | 59MB | 1,223 |
| the original's search, three days | 66,007,039 | 121MB | none, by definition |
| range Raptor, three days | 59,526,568 | 111MB | 1 |

With one day's file all but 8 of the losses of either search are on weekend dates. Three days remove nearly all of them: range Raptor's three days lose 1 of the 11,896, on a Sunday, and none of the journeys that one day of the original's search finds.

The range search also finds patterns the original's does not, from stations where the original gives up early: it takes a search's next departure time from what that search reached, so a station whose first footpath opens later in the day (ASM in this feed) gets no patterns at all from the original.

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

A footpath may be limited to a first date, a last date and days of the week. Patterns are generated
from those open on the date they are generated for, and a query takes only those open on the date it
searches. After midnight of that date a footpath must be open on the next date too, and is otherwise
shut from 24:00.

A footpath with a `start_time` and `end_time` is set off on only between them, by both generators and
the query. A passenger there while it is closed waits for it to next open, as described by
connection-scan-algorithm-lin.

The times listed for a journey leave out interchange time: they are those of walking straight on
from one leg to the next.

`createDepartAfterQuery` gives the journeys a `MultipleCriteriaFilter` keeps. Pass your own `JourneyFilter[]` as its third argument to filter them another way, or `[]` for every journey.

`src/container.lin` does the same from the paths the environment names:

```
GTFS=/path/to/gtfs.zip
TRANSFER_PATTERNS=/path/to/transfer-patterns.gz
```

### Sets of stations

A query answers a set of origins and destinations with the best journeys from any of the one to any of the other, each naming the stations it uses. A journey does not walk from one origin to another or from one destination to another, a train which calls at several is boarded at the last origin and left at the first destination, and a station in both sets is not a destination. The order the stations are listed in makes no difference. For the best journeys to each of several stations, plan once for each and join the results.

### Reading a station at a time

The patterns can also be written a file per station:

```
lin build src/cli/pattern-files.lin -o pattern-files
./pattern-files transfer-patterns.gz ./stations
```

That writes `./stations/NRW.gz` and so on, each holding every pattern that touches that station. `createLazyTransferTreeRepository(createDirectoryPatternProvider("./stations"), stops)` reads a station when a query first asks for it, and keeps a hundred of them.

## Performance

This port 0.6.0 against [transfer-pattern-planner](https://github.com/planarnetwork/transfer-pattern-planner) at commit 9ddb0e4, with raptor at 3f1867f and connection-scan-algorithm at 8974e77. The GB rail feed built on 30 December 2026, the patterns of the 30 stations the queries start from on 12 January 2027, and the 24 queries of raptor's `test/performance.ts` on three dates at four times, with and without the filter. Lin 2.3.1 and Node 26.15.1 on an AMD Ryzen Threadripper 9980X (64 cores) with Linux 7.0, on 31 December 2026 at a load below 6, the programs taking turns. Generation figures are the median of three runs; totals are wall clock. Raptor finds 502,047 patterns of the 30 stations in the original and 431,832 here, the connection scan 515,964 in both.

| generation | transfer-pattern-planner | this port | transfer-pattern-planner | this port |
|---|---|---|---|---|
| | 1 thread | 1 thread | 8 threads | 8 threads |
| csa: load and prepare | 3.9s | 1.3s | 3.9s | 1.3s |
| csa: plan 30 stations | 20.6s | 15.1s | 3.1s | 2.4s |
| csa: merge | 0.56s | 0.07s | 0.63s | 0.07s |
| csa: total | 25.1s | 16.5s | 7.7s | 3.9s |
| csa: peak memory | 0.91GB | 0.63GB | 1.22GB | 0.63GB |
| raptor: load and prepare | 3.8s | 1.2s | 3.7s | 1.2s |
| raptor: plan 30 stations | 26.8s | 2.8s | 5.7s | 0.45s |
| raptor: merge | 0.58s | 0.06s | 0.61s | 0.06s |
| raptor: total | 31.2s | 4.2s | 10.1s | 1.8s |
| raptor: peak memory | 0.86GB | 0.44GB | 1.93GB | 0.49GB |

The whole feed for 14 January 2027, 3,037 stations, this port on 64 threads of the same machine, the median of three runs:

| whole feed | patterns | plan | merge | total | peak memory |
|---|---|---|---|---|---|
| raptor | 31,342,801 | 5.1s | 1.9s | 8.4s | 1.6GB |
| csa | 36,895,249 | 13s | 2.3s | 17s | 1.5GB |

Several dates share the load of the feed. With Raptor the weekday, Saturday and Sunday combined take 17s at a peak of 2.0GB, the fortnight from 14 January with a file for each day 74s at 2.9GB, and that fortnight combined 83s, which needs 6.4GB.

| queries | transfer-pattern-planner | this port |
|---|---|---|
| read the feed | 4.3s | 1.7s |
| read the patterns | 124ms | 42ms |
| 576 plans | 204ms | 148ms |

The query figures are the median of seven runs of `test/compare/journeys.lin` and `journeys.mjs`, both reading the original's Raptor file of the 30 stations. Each time covers only its own step. The 576 plans keep every journey and write them after the timer stops, and the feed is still held when the time is taken, so releasing it is not counted.

With the connection scan's patterns this port finds the same as the original, and the same journeys, each program reading the file the other wrote. Raptor's patterns differ as described above, and so do the journeys planned from them.

## Differences from the original

- Classes are records, and their methods functions that take the record first. `new X(...)` is `createX(...)`.
- Patterns are generated by Raptor with range Raptor, which finds fewer of them: see "Which patterns a file holds".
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
