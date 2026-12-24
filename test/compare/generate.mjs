// Generates the patterns of the stations in queries.mjs with the original, on worker threads that
// share the timetable as its command line does, which the published package leaves out.
//
//   node generate.mjs <node_modules> <gtfs.zip> 2027-01-12 raptor|csa <workers> <out.gz>
import { createReadStream, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { STATIONS } from "./queries.mjs";

const library = (modules, name) => import(pathToFileURL(resolve(modules, name, "dist/esm/index.js")).href);

async function main() {
  const [modules, feed, dateString, algorithm, count, output] = process.argv.slice(2);
  const date = new Date(dateString);
  const started = performance.now();
  let timetable;

  if (algorithm === "csa") {
    const { loadGtfs } = await library(modules, "connection-scan-algorithm");
    const { shareTimetable } =
      await import(pathToFileURL(resolve(modules, "transfer-pattern-planner/dist/esm/generate/index.js")).href);

    timetable = { timetable: shareTimetable(await loadGtfs(createReadStream(feed)), date) };
  }
  else {
    const { loadGTFS } = await library(modules, "@gb-transit/gtfs-loader");
    const { createNetwork } = await library(modules, "raptor-journey-planner");
    const network = createNetwork(await loadGTFS(createReadStream(feed)), date);

    timetable = {
      timetable: network.timetable,
      stopIds: network.stopIds,
      transfers: network.transfers,
      stations: network.stations
    };
  }

  console.error(`load: ${Math.round(performance.now() - started)}ms`);

  const planning = performance.now();
  const stops = [...STATIONS];
  const workDir = mkdtempSync(join(tmpdir(), "transfer-patterns-"));
  const parts = Array.from({ length: Number(count) }, (_, id) => join(workDir, `worker-${id}.gz`));

  await Promise.all(parts.map(part => new Promise((done, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { modules, algorithm, date: date.toISOString(), output: part, ...timetable }
    });

    worker.on("message", message => {
      if (message === "done") {
        done();
        worker.terminate();
      }
      else {
        worker.postMessage(stops.shift() ?? null);
      }
    });
    worker.on("error", reject);
  })));

  console.error(`plan: ${Math.round(performance.now() - planning)}ms`);

  const { TransferPatternMerge } =
    await import(pathToFileURL(resolve(modules, "transfer-pattern-planner/dist/esm/generate/index.js")).href);
  const merging = performance.now();
  const { patterns } = await new TransferPatternMerge(workDir).merge(parts, output);

  rmSync(workDir, { recursive: true, force: true });
  console.error(`merge: ${Math.round(performance.now() - merging)}ms, ${patterns} patterns`);
}

async function worker(input) {
  const generate = await import(
    pathToFileURL(resolve(input.modules, "transfer-pattern-planner/dist/esm/generate/index.js")).href
  );
  let query;

  if (input.algorithm === "csa") {
    // the published index does not export this one
    const { ConnectionScanPatternQuery } = await import(pathToFileURL(
      resolve(input.modules, "transfer-pattern-planner/dist/esm/generate/ConnectionScanPatternQuery.js")
    ).href);

    query = new ConnectionScanPatternQuery(generate.readSharedTimetable(input.timetable));
  }
  else {
    const { timetable, stopIds, stations, transfers } = input;
    const stopIndex = new Map(stopIds.map((stop, index) => [stop, index]));

    query = new generate.TransferPatternQuery(
      { timetable, stopIds, stopIndex, stations, transfers, trips: [] },
      () => new generate.StringResults()
    );
  }

  const date = new Date(input.date);
  const patterns = new generate.TransferPatternFile(input.output);

  parentPort.on("message", async stop => {
    if (stop === null) {
      await patterns.close();
      parentPort.postMessage("done");

      return;
    }

    await patterns.store(query.plan(stop, date));
    parentPort.postMessage("ready");
  });

  parentPort.postMessage("ready");
}

if (isMainThread) {
  await main();
}
else {
  await worker(workerData);
}
