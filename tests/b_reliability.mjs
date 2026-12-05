import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

// PLAYWRIGHT_MODULE 可指向环境中已有的 Playwright 模块。
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const base = process.env.COLLAB_TEST_URL ?? "http://127.0.0.1:8765";
const browser = await chromium.launch({ channel: "msedge" });

try {
    const post = async (path, data) => {
        const response = await fetch(base + path, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data),
        });
        const result = await response.json();
        assert.equal(result.ok, true, JSON.stringify(result));
        return { ...result.data.room, ...result.data.member, member_token: result.data.member_token };
    };
    const first = await post("/api/rooms", { title: "可靠性联调", display_name: "甲" });
    const second = await post("/api/rooms/join", { room_code: first.room_code, display_name: "乙" });
    const third = await post("/api/rooms/join", { room_code: first.room_code, display_name: "丙" });

    async function pageFor(identity, dropFirstAck = false) {
        const page = await browser.newPage();
        page.on("console", message => { if (message.type() === "error") console.error(message.text()); });
        page.on("pageerror", error => console.error(error.message));
        await page.route(base + "/b-test-js/*.js", async route => {
            const name = new URL(route.request().url()).pathname.split("/").at(-1);
            await route.fulfill({
                contentType: "text/javascript",
                body: await readFile(new URL("../frontend/js/" + name, import.meta.url), "utf8"),
            });
        });
        if (dropFirstAck) {
            await page.addInitScript(() => {
                let drop = true;
                const NativeWebSocket = window.WebSocket;
                window.WebSocket = class extends NativeWebSocket {
                    constructor(...args) {
                        super(...args);
                        this.addEventListener("message", event => {
                            if (drop && JSON.parse(event.data).type === "ACK") {
                                drop = false;
                                event.stopImmediatePropagation();
                            }
                        });
                    }
                };
            });
        }
        await page.goto(base + "/health");
        await page.evaluate(async session => {
            const sync = await import("/b-test-js/reconnect_sync.js");
            const simulator = await import("/b-test-js/network_simulator.js");
            const sender = await import("/b-test-js/reliable_sender.js");
            const changes = [];
            sync.networkEvents.addEventListener("network-event", event => changes.push(event.detail));
            const frames = [];
            const state = { snapshot: null };
            const disconnect = sync.connectRoom({
                ...session, onSnapshot: snapshot => { state.snapshot = snapshot; },
                onRoomEvent: frame => frames.push(frame),
            });
            window.test = { ...sync, ...simulator, ...sender, changes, frames, state, disconnect };
        }, identity);
        await page.waitForFunction(() => window.test.getMetrics().sync_completed);
        return page;
    }

    const one = await pageFor(first, true);
    const two = await pageFor(second);
    const three = await pageFor(third);
    await one.waitForFunction(id => window.test.frames.some(frame =>
        frame.type === "MEMBER_STATUS" && frame.payload.member_id === id && frame.payload.online), third.member_id);
    const operation = await one.evaluate(() => window.test.enqueueOperation("CARD_CREATE", { text: "丢回执" }));
    assert.equal(operation.ok, true);
    await one.waitForFunction(() => {
        const m = window.test.getMetrics();
        return m.retry_count === 1 && m.dedup_count === 1 && m.pending_count === 0;
    });
    assert.equal(await two.evaluate(() => window.test.frames.filter(frame => frame.type === "ROOM_EVENT").length), 1);

    assert.equal(await one.evaluate(() => window.test.startExperiment({ delay_ms: 300, duplicate_count: 1 }).ok), true);
    await one.evaluate(() => window.test.enqueueOperation("CARD_CREATE", { text: "重复投递" }));
    assert.equal(await one.evaluate(() => window.test.getMetrics().pending_count), 1);
    await one.waitForFunction(() => window.test.getMetrics().dedup_count === 2);
    await one.waitForFunction(() => window.test.getMetrics().room_version === 2);

    assert.equal(await one.evaluate(() => window.test.simulateDisconnect(60000).ok), true);
    const offline = await one.evaluate(() => window.test.enqueueOperation("CARD_CREATE", { text: "离线补发" }));
    assert.equal(offline.ok, true);
    assert.equal(await one.evaluate(() => window.test.getMetrics().pending_count), 1);
    await two.evaluate(() => window.test.enqueueOperation("CARD_CREATE", { text: "断线期间的其他成员" }));
    await two.waitForFunction(() => window.test.getMetrics().room_version === 3);
    assert.equal(await one.evaluate(() => window.test.stopExperiment().ok), true);
    await one.waitForFunction(() => {
        const m = window.test.getMetrics();
        return m.sync_completed && m.room_version === 4 && m.pending_count === 0 && m.recovery_time_ms !== null;
    });
    await three.waitForFunction(() => window.test.getMetrics().room_version === 4);
    assert.deepEqual(await one.evaluate(() => window.test.state.snapshot.cards.map(card => card.text)),
        ["丢回执", "重复投递", "断线期间的其他成员", "离线补发"]);

    const invalid = await one.evaluate(() =>
        window.test.enqueueOperation("CARD_DELETE", { card_id: "not-found" }));
    await one.waitForFunction(id => window.test.changes.some(event =>
        event.type === "operation_failed" && event.operation_id === id && event.error.code === "CARD_NOT_FOUND"),
    invalid.operation_id);
    await one.waitForFunction(() => window.test.getMetrics().rtt_ms !== null);
    console.log("通过：三客户端、在线状态、ACK 丢失重试、重复去重、延迟、断线补发、快照一致、拒绝回执和 RTT");
} finally {
    await browser.close();
}
