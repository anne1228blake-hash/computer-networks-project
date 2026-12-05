import { clearSender, createSender } from "./reliable_sender.js";
import { bindSimulator, transmitOperation } from "./network_simulator.js";

export const networkEvents = new EventTarget();
const initial = () => ({
    connection_status: "disconnected", rtt_ms: null, pending_count: 0,
    retry_count: 0, dedup_count: 0, room_version: null,
    recovery_time_ms: null, sync_completed: false,
});
let metrics = initial();
let closeRoom;

export function getMetrics() {
    return { ...metrics };
}

export function getRecoveryStatus() {
    const { connection_status, room_version, recovery_time_ms, sync_completed } = metrics;
    return { connection_status, room_version, recovery_time_ms, sync_completed };
}

function emit(type, detail = {}) {
    networkEvents.dispatchEvent(new CustomEvent("network-event", {
        detail: { type, timestamp_ms: Date.now(), metrics: getMetrics(), ...detail },
    }));
}

// C 提供渲染回调。单个页面使用一条房间连接，切换房间时先关闭旧连接。
export function connectRoom({ room_id, member_id, member_token, onSnapshot, onRoomEvent, onError }) {
    if (![room_id, member_id, member_token].every(value => typeof value === "string" && value)
        || typeof onSnapshot !== "function" || typeof onRoomEvent !== "function") {
        throw new TypeError("房间身份和状态回调必填");
    }
    closeRoom?.();
    metrics = initial();
    let socket;
    let endSocket;
    let reconnectTimer;
    let backoff = 1000;
    let disconnectedAt;
    let paused = false;
    let closed = false;
    let previousRun = Promise.resolve();
    const sender = createSender(room_id, member_id, (type, detail) => {
        if (closed) return;
        metrics.pending_count = sender.pendingCount;
        if (type === "retry") metrics.retry_count++;
        if (type === "deduplicated") metrics.dedup_count++;
        emit(type, detail);
    });

    function retryConnection() {
        if (closed || paused || socket || reconnectTimer !== undefined) return;
        reconnectTimer = setTimeout(() => {
            reconnectTimer = undefined;
            open();
        }, backoff);
        backoff = Math.min(backoff * 2, 10000);
    }

    function recordDisconnect() {
        disconnectedAt ??= performance.now();
        metrics.connection_status = "disconnected";
        metrics.sync_completed = false;
        metrics.rtt_ms = null;
        emit("disconnected");
    }

    function open() {
        const url = new URL(`/ws/rooms/${encodeURIComponent(room_id)}`, location.href);
        url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
        const ws = new WebSocket(url);
        socket = ws;
        const lifetime = new AbortController();
        let deadline;
        let heartbeat;
        let ping;
        let ready = false;
        let waitingSnapshot = false;
        let buffered = [];
        const versionIsValid = value => Number.isSafeInteger(value) && value >= 0;
        const send = frame => ws.send(JSON.stringify(frame));

        function end(retry = true) {
            if (socket !== ws) return;
            socket = undefined;
            lifetime.abort();
            clearTimeout(deadline);
            clearInterval(heartbeat);
            ws.close();
            if (!closed) recordDisconnect();
            if (retry) retryConnection();
        }

        const timeout = () => {
            clearTimeout(deadline);
            deadline = setTimeout(end, 10000);
        };

        function requestSnapshot() {
            if (waitingSnapshot) return;
            waitingSnapshot = true;
            send({ type: "SYNC_REQUEST" });
            timeout();
        }

        function applyEvent(frame) {
            onRoomEvent(frame);
            metrics.room_version = frame.room_version;
        }

        ws.addEventListener("open", () => {
            if (socket === ws) send({ type: "AUTH", payload: { member_token } });
        });
        ws.addEventListener("close", () => end());
        ws.addEventListener("error", () => end());
        ws.addEventListener("message", event => {
            if (socket !== ws) return;
            let frame;
            try {
                frame = JSON.parse(event.data);
                if (!frame || typeof frame.type !== "string") return;
            } catch {
                return;
            }
            try {
                if (frame.type === "ERROR") {
                    const error = frame.error ?? frame.payload?.error ?? frame.payload;
                    if (!ready) end(false);
                    onError?.(error);
                    return;
                }
                if (frame.type === "READY" && !ready) {
                    ready = true;
                    clearTimeout(deadline);
                    metrics.connection_status = "recovering";
                    emit("metrics_changed");
                    const sendPing = () => {
                        ping = { nonce: String(performance.now()), sentAt: performance.now() };
                        send({ type: "PING", payload: { nonce: ping.nonce } });
                    };
                    sendPing();
                    heartbeat = setInterval(sendPing, 5000);
                    previousRun = previousRun.then(() => sender.run(
                        (operation, signal, sent) => transmitOperation(send, operation, signal, sent),
                        lifetime.signal,
                        () => { if (!metrics.sync_completed) requestSnapshot(); },
                    )).catch(() => {
                        if (socket === ws) {
                            end();
                            onError?.({ code: "QUEUE_ERROR", message: "待发队列处理失败，正在重新连接" });
                        }
                    });
                    return;
                }
                if (!ready) return;
                if (frame.type === "ACK") sender.acceptAck(frame);
                if (frame.type === "PONG" && ping && frame.payload?.nonce === ping.nonce) {
                    metrics.rtt_ms = Math.round(performance.now() - ping.sentAt);
                    ping = undefined;
                    emit("metrics_changed");
                }
                if (frame.type === "MEMBER_STATUS" && metrics.sync_completed) {
                    onRoomEvent(frame);
                }
                if (frame.type === "ROOM_EVENT" && versionIsValid(frame.room_version)) {
                    if (!metrics.sync_completed) buffered.push(frame);
                    else if (frame.room_version === metrics.room_version + 1) {
                        applyEvent(frame);
                        emit("metrics_changed");
                    } else if (frame.room_version > metrics.room_version) {
                        buffered.push(frame);
                        metrics.sync_completed = false;
                        metrics.connection_status = "recovering";
                        emit("metrics_changed");
                        requestSnapshot();
                    }
                }
                if (frame.type === "SNAPSHOT" && waitingSnapshot && versionIsValid(frame.payload?.room_version)) {
                    clearTimeout(deadline);
                    waitingSnapshot = false;
                    onSnapshot(frame.payload);
                    metrics.room_version = frame.payload.room_version;
                    buffered = buffered.filter(item => item.room_version > metrics.room_version)
                        .sort((a, b) => a.room_version - b.room_version);
                    while (buffered.length && buffered[0].room_version <= metrics.room_version + 1) {
                        const item = buffered.shift();
                        if (item.room_version > metrics.room_version) applyEvent(item);
                    }
                    if (buffered.length) {
                        requestSnapshot();
                        return;
                    }
                    metrics.sync_completed = true;
                    metrics.connection_status = "connected";
                    backoff = 1000;
                    if (disconnectedAt !== undefined) {
                        metrics.recovery_time_ms = Math.round(performance.now() - disconnectedAt);
                        disconnectedAt = undefined;
                    }
                    emit("sync_completed");
                }
            } catch {
                end();
                onError?.({ code: "SYNC_ERROR", message: "房间状态处理失败，正在重新连接" });
            }
        });

        endSocket = end;
        timeout();
        metrics.connection_status = "connecting";
        emit("reconnecting");
    }

    function stopRetry() {
        clearTimeout(reconnectTimer);
        reconnectTimer = undefined;
    }
    bindSimulator({
        pause() {
            paused = true;
            stopRetry();
            if (socket) endSocket(false);
            else recordDisconnect();
        },
        resume() {
            if (closed) return;
            paused = false;
            if (!socket) open();
        },
    });
    open();
    const disconnect = () => {
        if (closed) return;
        closed = true;
        stopRetry();
        if (socket) endSocket(false);
        bindSimulator(undefined);
        clearSender();
        metrics = initial();
        emit("disconnected");
    };
    closeRoom = disconnect;
    return disconnect;
}
