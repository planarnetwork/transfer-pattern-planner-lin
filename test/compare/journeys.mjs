// Writes what the original plans from a pattern file, in the form journeys.lin writes what the port
// plans.
//
//   node journeys.mjs <node_modules> <gtfs.zip> <patterns.gz> > original.txt
import { createReadStream } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { QUERIES, DATES, TIMES } from "./queries.mjs";

const [modules, feed, patternFile] = process.argv.slice(2);
const { loadGtfs, StopTable, PatternLoader, DepartAfterQuery } =
  await import(pathToFileURL(resolve(modules, "transfer-pattern-planner/dist/esm/index.js")).href);

let started = performance.now();
const stops = new StopTable();
const gtfs = await loadGtfs(createReadStream(feed), stops);
console.error(`feed: ${Math.round(performance.now() - started)}ms`);

started = performance.now();
const patterns = await new PatternLoader(stops).load(createReadStream(patternFile));
console.error(`patterns: ${Math.round(performance.now() - started)}ms`);

const unfiltered = new DepartAfterQuery(gtfs, patterns, []);
const filtered = new DepartAfterQuery(gtfs, patterns);
const out = [];

const time = value => value >= 2147483647 ? "-" : String(value);

function write(journeys) {
  for (const j of journeys) {
    out.push(`J ${j.origin} ${j.destination} ${j.departureTime} ${j.arrivalTime}`);

    for (const leg of j.legs) {
      if (leg.trip === undefined) {
        out.push(`T ${leg.origin} ${leg.destination} ${leg.duration} ${time(leg.startTime)} ${time(leg.endTime)}`);
      }
      else {
        const calls = leg.stopTimes
          .map(s => `${s.stop}:${s.arrivalTime}:${s.departureTime}:${s.pickUp ? 1 : 0}${s.dropOff ? 1 : 0}`);

        out.push(`R ${leg.origin} ${leg.destination} ${leg.trip.tripId} ${calls.join(" ")}`);
      }
    }
  }
}

started = performance.now();

const planned = [];

for (const date of DATES) {
  const day = new Date(Math.floor(date / 10000), Math.floor(date / 100) % 100 - 1, date % 100);

  for (const at of TIMES) {
    for (const [origins, destinations] of QUERIES) {
      planned.push({
        title: `Q ${date} ${at} ${origins.join()} ${destinations.join()}`,
        unfiltered: await unfiltered.plan(origins, destinations, day, at),
        filtered: await filtered.plan(origins, destinations, day, at)
      });
    }
  }
}

// timed before anything is written, so that the output does not count
console.error(`queries: ${Math.round(performance.now() - started)}ms`);

for (const query of planned) {
  out.push(query.title);
  write(query.unfiltered);
  out.push("F");
  write(query.filtered);
}

console.log(out.join("\n"));
