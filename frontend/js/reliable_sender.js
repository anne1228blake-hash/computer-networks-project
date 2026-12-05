const types = new Set(["CARD_CREATE", "CARD_UPDATE", "CARD_DELETE", "COMMENT_CREATE", "VOTE"]);
export const failure = (code, message) => ({ ok: false, error: { code, message } });
let sender;

export function enqueueOperation(type, payload) {
    return sender?.enqueue(type, payload)
        ?? Promise.resolve(failure("INVALID_STATE", "请先连接房间"));
}

function openQueue() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open("collaboration-operations", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("queues");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

export function createSender(roomId, memberId, changed) {
    const key = JSON.stringify([roomId, memberId]);
    let database;
    let active;
    let wake;
    let pendingCount = 0;

    // 同一事务生成序号并保存原始消息，页面重载也能继续用原编号补发。
    async function update(change) {
        const db = await (database ??= openQueue().catch(error => {
            database = undefined;
            throw error;
        }));
        return new Promise((resolve, reject) => {
            const tx = db.transaction("queues", "readwrite");
            const store = tx.objectStore("queues");
            const request = store.get(key);
            let result;
            let count;
            request.onsuccess = () => {
                const state = request.result ?? { clientId: Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join(""), seq: 0, records: [] };
                result = change(state);
                count = state.records.filter(record => !record.error).length;
                store.put(state, key);
            };
            tx.oncomplete = () => {
                pendingCount = count;
                changed("metrics_changed");
                resolve(result);
            };
            tx.onabort = () => reject(tx.error);
        });
    }

    const instance = {
        get pendingCount() { return pendingCount; },
        async enqueue(type, payload) {
            const needsCard = type !== "CARD_CREATE";
            const needsText = ["CARD_CREATE", "CARD_UPDATE", "COMMENT_CREATE"].includes(type);
            if (!types.has(type) || !payload
                || (needsCard && (typeof payload.card_id !== "string" || !payload.card_id.trim()))
                || (needsText && (typeof payload.text !== "string" || !payload.text.trim() || payload.text.trim().length > 500))
                || (type === "VOTE" && ![0, 1].includes(payload.value))) {
                return failure("INVALID_INPUT", "操作类型或参数无效");
            }
            const body = {};
            if (needsCard) body.card_id = payload.card_id;
            if (needsText) body.text = payload.text;
            if (type === "VOTE") body.value = payload.value;
            try {
                const operationId = await update(state => {
                    const clientSeq = ++state.seq;
                    const operationId = `${state.clientId}:${clientSeq}`;
                    state.records.push({ frame: {
                        type, room_id: roomId, client_id: state.clientId,
                        client_seq: clientSeq, operation_id: operationId, payload: body,
                    } });
                    return operationId;
                });
                wake?.();
                return { ok: true, operation_id: operationId };
            } catch {
                return failure("STORAGE_ERROR", "无法保存待发操作");
            }
        },
        acceptAck(ack) {
            if (ack.duplicate === true) changed("deduplicated", { operation_id: ack.operation_id });
            if (active?.id === ack.operation_id && ["ok", "rejected", "retryable"].includes(ack.status)) {
                active.finish(ack);
            }
        },
        // 逐条等回执，重连时仍按持久化顺序发送。断线中止计时，保留未确认记录。
        async run(transmit, signal, drained) {
            while (!signal.aborted) {
                const frame = await update(state => state.records.find(record => !record.error)?.frame);
                if (signal.aborted) return;
                if (!frame) {
                    drained();
                    await new Promise(resolve => {
                        const resume = () => {
                            signal.removeEventListener("abort", resume);
                            if (wake === resume) wake = undefined;
                            resolve();
                        };
                        wake = resume;
                        signal.addEventListener("abort", resume, { once: true });
                    });
                    continue;
                }
                const id = frame.operation_id;
                let ack;
                for (let attempt = 0; attempt <= 3 && !signal.aborted; attempt++) {
                    if (attempt) {
                        await wait(1000 * 2 ** (attempt - 1), signal);
                        if (signal.aborted) return;
                    }
                    ack = await new Promise((resolve, reject) => {
                        let timer;
                        const finish = (value, error) => {
                            clearTimeout(timer);
                            signal.removeEventListener("abort", cancel);
                            if (active?.finish === finish) active = undefined;
                            if (error) reject(error);
                            else resolve(value);
                        };
                        const cancel = () => finish();
                        active = { id, finish };
                        signal.addEventListener("abort", cancel, { once: true });
                        transmit(frame, signal, () => {
                            if (attempt) changed("retry", { operation_id: id });
                            timer = setTimeout(finish, 3000);
                        }).catch(error => finish(undefined, error));
                    });
                    if (ack && ack.status !== "retryable") break;
                }
                if (signal.aborted) return;
                const error = ack?.status === "ok" ? undefined
                    : ack?.error ?? { code: "ACK_TIMEOUT", message: "未收到操作确认" };
                await update(state => {
                    const index = state.records.findIndex(record => record.frame.operation_id === id);
                    if (index < 0) return;
                    if (error) state.records[index].error = error;
                    else state.records.splice(index, 1);
                });
                changed(error ? "operation_failed" : "operation_succeeded",
                    error ? { operation_id: id, error } : { operation_id: id });
            }
        },
    };
    sender = instance;
    return instance;
}

export function clearSender() {
    sender = undefined;
}

export function wait(ms, signal) {
    return new Promise(resolve => {
        if (signal?.aborted) return resolve();
        const timer = setTimeout(finish, ms);
        function finish() {
            clearTimeout(timer);
            signal?.removeEventListener("abort", finish);
            resolve();
        }
        signal?.addEventListener("abort", finish, { once: true });
    });
}
