// SPDX-License-Identifier: AGPL-3.0-only
import { formatKb } from "../format-kb.js";
import { tr, trCount } from "../i18n.js";
import { SkeletonBar } from "../ui/skeleton.jsx";
import { curveSegments, levelOf } from "./resources-math.js";

const TOP_ROWS = [0, 1, 2];
const CURVE = { width: 300, height: 72 };
const formatMemory = (mb) => formatKb(mb * 1024);

function Tile({ label, value, level = "idle", percent = null, note, loading }) {
  return (
    <div className={`nyres-tile ${level}`}>
      <span className="nyres-label">{label}</span>
      <strong>{loading ? <SkeletonBar w="56px" h={20} /> : value}</strong>
      {percent !== null && <span className="nyres-bar" aria-hidden="true"><i style={{ width: `${percent}%` }} /></span>}
      <small title={typeof note === "string" ? note : undefined}>{loading ? <SkeletonBar w="80%" h={10} /> : note}</small>
    </div>
  );
}

export function consumerLabel({ kind, name }) {
  if (kind === "vm") return name ? tr("resources.virtualMachineNamed", name) : tr("resources.virtualMachine");
  if (kind === "agents") return tr("resources.noyauAgents");
  if (kind === "noyau") return "Noyau";
  return name;
}

// The two boxes below stay in the page while their content is swapped: Safari moves up a page scrolled to its end when they leave it, even for an instant.
function Consumers({ consumers, totalMb, loading }) {
  return (
    <section className="nyres-block" aria-label={tr("resources.mostMemory")}>
      <h4>{tr("resources.mostMemory")}</h4>
      <div className="nyres-list">
        {loading && <ol className="nyres-consumers">{TOP_ROWS.map((row) => <li key={row}><SkeletonBar w="45%" h={12} /><SkeletonBar w="48px" h={12} /><span className="nyres-bar" /></li>)}</ol>}
        {!loading && consumers.length === 0 && <p className="nyres-none">{tr("resources.noProcessList")}</p>}
        {consumers.length > 0 && (
          <ol className="nyres-consumers">
            {consumers.map((entry) => (
              <li key={entry.id}>
                <span className="nyres-consumer-name" title={consumerLabel(entry)}><b>{consumerLabel(entry)}</b>{entry.processes > 1 && <small>{trCount(entry.processes, "resources.process", "resources.processes")}</small>}</span>
                <em>{formatMemory(entry.rssMb)}</em>
                <span className="nyres-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, (entry.rssMb / totalMb) * 100)}%` }} /></span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

function MemoryCurve({ points, now, loading }) {
  const { width, height } = CURVE;
  const segments = curveSegments(points, { now, width, height });
  const percents = points.map((point) => point.percent);
  const range = segments.length ? tr("resources.range", Math.min(...percents), Math.max(...percents)) : "";
  return (
    <section className="nyres-block" aria-label={tr("resources.memoryLastHour")}>
      <h4>{tr("resources.memoryLastHour")}{range && <small>{range}</small>}</h4>
      <div className="nyres-curve">{segments.length > 0 ? (
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={`${tr("resources.memoryLastHour")}: ${range}`}>
          {segments.map((line) => <g key={line[0][0]}>
            <polygon points={`${line[0][0]},${height} ${line.map((point) => point.join(",")).join(" ")} ${line.at(-1)[0]},${height}`} />
            <polyline points={line.map((point) => point.join(",")).join(" ")} vectorEffect="non-scaling-stroke" />
          </g>)}
        </svg>
      ) : <p className="nyres-none">{loading ? "" : tr("resources.curveSoon")}</p>}</div>
      <p className="nyres-axis"><span>{tr("resources.hourAgo")}</span><span>{tr("resources.now")}</span></p>
    </section>
  );
}

/** What the home shows without a click: processor, memory, storage, temperature, the largest users of memory and the last hour. */
export function ResourcesOverview({ data, hardware }) {
  const loading = !data;
  const memory = data?.memory;
  const disk = data?.disk;
  const temperature = hardware?.cpuTemp ?? null;
  return (
    <div className="nyres-overview" aria-busy={loading || undefined}>
      <div className="nyres-tiles">
        <Tile label={tr("resources.processor")} loading={loading} value={`${data?.cpu.percent}%`} percent={data?.cpu.percent ?? 0} level={levelOf(data?.cpu.percent)} note={tr("resources.threads", data?.cpu.cores)} />
        <Tile label={tr("resources.memory")} loading={loading} value={`${memory?.percent}%`} percent={memory?.percent ?? 0} level={levelOf(memory?.percent)} note={memory && tr("resources.usedOf", formatMemory(memory.usedMb), formatMemory(memory.totalMb))} />
        {(loading || disk) && <Tile label={tr("common.storage")} loading={loading} value={`${disk?.percent}%`} percent={disk?.percent ?? 0} level={levelOf(disk?.percent, 80, 90)} note={disk && tr("resources.free", formatKb(disk.availableKb))} />}
        {temperature !== null && <Tile label={tr("resources.temperature")} value={`${temperature} °C`} percent={Math.min(100, temperature)} level={{ hot: "alert", warm: "warn" }[hardware.state] || "ok"} note={hardware.alertLabel ? tr(hardware.alertLabel) : tr("resources.processor")} />}
      </div>
      <div className="nyres-blocks">
        <Consumers consumers={data?.consumers || []} totalMb={memory?.totalMb || 1} loading={loading} />
        {(loading || data.memoryHistory) && <MemoryCurve points={data?.memoryHistory || []} now={data?.timestamp || 0} loading={loading} />}
      </div>
    </div>
  );
}
