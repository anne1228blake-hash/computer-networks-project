import { failure } from "./reliable_sender.js";
export { getMetrics, getRecoveryStatus } from "./reconnect_sync.js";

let hooks;
let enabled = false;
let delay = 0;
let duplicates = 0;
let offlineTimer;
const delayed = new Set();

const ok = () => ({ ok: true });
const invalid = () => failure("INVALID_INPUT", "网络实验参数无效");
const inactive = () => failure("INVALID_STATE", "请先连接房间并开始实验");
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

export function bindSimulator(connection) {
    stopExperiment();
    hooks = connection;
}

export function startExperiment(config = {}) {
    if (!config || typeof config !== "object" || Array.isArray(config)) return invalid();
    const { delay_ms = 0, disconnect_ms = 0, duplicate_count = 0 } = config;
    if (!integer(delay_ms, 0, 10000) || !integer(disconnect_ms, 0, 60000)
        || !integer(duplicate_count, 0, 3)) return invalid();
    if (!hooks) return inactive();
    stopExperiment();
    enabled = true;
    delay = delay_ms;
    duplicates = duplicate_count;
    return disconnect_ms ? simulateDisconnect(disconnect_ms) : ok();
}

export function stopExperiment() {
    enabled = false;
    delay = duplicates = 0;
    for (const sendNow of delayed) sendNow();
    if (offlineTimer !== undefined) {
        clearTimeout(offlineTimer);
        offlineTimer = undefined;
        hooks?.resume();
    }
    return ok();
}

export function setDelay(ms) {
    if (!integer(ms, 0, 10000)) return invalid();
    if (!enabled) return inactive();
    delay = ms;
    return ok();
}

export function setDuplicateCount(count) {
    if (!integer(count, 0, 3)) return invalid();
    if (!enabled) return inactive();
    duplicates = count;
    return ok();
}

export function simulateDisconnect(ms) {
    if (!integer(ms, 1, 60000)) return invalid();
    if (!enabled) return inactive();
    clearTimeout(offlineTimer);
    hooks.pause();
    offlineTimer = setTimeout(() => {
        offlineTimer = undefined;
        hooks?.resume();
    }, ms);
    return ok();
}

export async function transmitOperation(send, frame, signal, sent) {
    if (delay) {
        await new Promise(resolve => {
            const timer = setTimeout(finish, delay);
            function finish() {
                clearTimeout(timer);
                delayed.delete(finish);
                signal.removeEventListener("abort", finish);
                resolve();
            }
            delayed.add(finish);
            signal.addEventListener("abort", finish, { once: true });
            if (signal.aborted) finish();
        });
    }
    if (signal.aborted) return;
    send(frame);
    sent();
    for (let index = 0; index < duplicates; index++) send(frame);
}
