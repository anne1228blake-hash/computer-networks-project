
document.addEventListener('DOMContentLoaded', () => {
    'use strict';

    const T = TeamSync;

    const fields = {
        summary: 'summaryContent',
        conclusions: 'conclusionContent',
        todos: 'todoContent',
        risks: 'riskContent'
    };

    const labels = {
        summary: '讨论摘要',
        conclusions: '最终结论',
        todos: '待办事项',
        risks: '风险及未决问题'
    };

    // 页面由 Python 服务提供时使用同源地址；
    // 使用 VS Code Live Server 时连接本地 Python 服务。
    const API_ROOT = location.port === '8000'
        ? ''
        : 'http://127.0.0.1:8000';

    let draft = null;
    let generating = false;

    const el = id => T.el(id);

    function status(message) {
        el('summaryStatus').textContent = message;
    }

    function configStatus(message) {
        el('aiConfigStatus').textContent = message;
    }

    // 统一 API 请求
    async function request(path, body) {
        let response;

        try {
            const controller = new AbortController();
            const timer = setTimeout(
                () => controller.abort(),
                120000
            );

            try {
                response = await fetch(API_ROOT + path, {
                    method: body === undefined ? 'GET' : 'POST',
                    headers: body === undefined
                        ? {}
                        : { 'Content-Type': 'application/json' },
                    body: body === undefined
                        ? undefined
                        : JSON.stringify(body),
                    signal: controller.signal
                });
            } finally {
                clearTimeout(timer);
            }

        } catch (e) {
            if (e.name === 'AbortError') {
                throw Error('请求超时，请检查网络或模型服务状态。');
            }

            throw Error(
                '无法连接 AI 后端，请先运行 python ai/summary_service.py'
            );
        }

        let data;

        try {
            data = await response.json();
        } catch {
            throw Error('后端返回的不是有效 JSON，请检查 Python 服务。');
        }

        if (!response.ok) {
            throw Error(data.error || `请求失败：HTTP ${response.status}`);
        }

        return data;
    }

    // 模型列表：只展示服务商真实返回的模型
    function renderModels(models) {
        const list = el('aiModelList');

        if (!Array.isArray(models) || models.length === 0) {
            throw Error('服务商没有返回可用模型。');
        }

        list.replaceChildren();

        [...new Set(models)].forEach(model => {
            const option = document.createElement('option');
            option.value = model;
            list.appendChild(option);
        });
    }

    // 获取当前配置
    function getConfig() {
        return {
            base_url: el('aiBaseUrl').value.trim(),
            api_key: el('aiApiKey').value.trim(),
            model: el('aiModel').value.trim(),
            protocol: el('aiProtocol').value
        };
    }

    // 保存配置
    async function saveConfig() {
        const config = getConfig();

        if (!config.base_url) {
            throw Error('请填写 API Base URL。');
        }

        if (!config.model) {
            throw Error('请填写模型 ID。');
        }

        const result = await request(
            '/api/ai/config',
            config
        );

        configStatus(
            '配置保存成功 · ' +
            (result.has_key ? 'API Key 已设置' : '尚未设置 API Key')
        );

        // 不清空输入框中的密钥
        return result;
    }

    // 保存配置按钮
    el('saveAiConfigBtn').onclick = async () => {
        try {
            await saveConfig();
        } catch (e) {
            configStatus(e.message);
        }
    };

    // 获取真实模型列表
    el('loadAiModelsBtn').onclick = async () => {
        const button = el('loadAiModelsBtn');

        button.disabled = true;
        configStatus('正在连接模型服务并获取模型列表……');

        try {
            await saveConfig();

            const result = await request(
                '/api/ai/models',
                {}
            );

            renderModels(result.models);

            configStatus(
                `成功获取 ${result.models.length} 个真实模型，请选择或填写模型 ID。`
            );

        } catch (e) {
            configStatus(
                '获取模型列表失败：' + e.message +
                '。可以手动填写服务商提供的模型 ID。'
            );
        } finally {
            button.disabled = false;
        }
    };

    // 测试真实 API 连接
    el('testAiBtn').onclick = async () => {
        const button = el('testAiBtn');

        button.disabled = true;
        configStatus('正在发送真实 AI 测试请求……');

        try {
            await saveConfig();

            const result = await request(
                '/api/ai/test',
                {}
            );

            if (!result.ok) {
                throw Error('模型连接测试未通过。');
            }

            configStatus(
                `连接成功！模型：${result.model}；协议：${result.protocol}；回复：${result.reply}`
            );

        } catch (e) {
            configStatus('连接失败：' + e.message);
        } finally {
            button.disabled = false;
        }
    };

    // 页面初始化：恢复 Python 服务中已有配置
    async function loadConfig() {
        try {
            const config = await request('/api/ai/config');

            el('aiBaseUrl').value =
                config.base_url || 'https://api.openai.com/v1';

            el('aiModel').value = config.model || '';

            el('aiProtocol').value =
                config.protocol || 'responses';

            if (config.has_key) {
                el('aiApiKey').placeholder =
                    '服务端已有密钥，留空即可';
                configStatus(
                    '已读取服务端配置，密钥已保存，可直接测试连接。'
                );
            } else {
                configStatus(
                    '请填写 API 地址、密钥和模型 ID。'
                );
            }

        } catch (e) {
            configStatus(e.message);
        }
    }

    // 展示当前房间和总结
    function display() {
        const room = T.state.room;

        el('aiRoomInfo').textContent = room
            ? `当前房间：${room.name}（${room.id}），${room.cards.length} 张卡片、${room.comments.length} 条评论。`
            : '请先创建或加入协作房间。';

        draft = T.state.summary;

        for (const [key, id] of Object.entries(fields)) {
            el(id).value = draft?.[key] || '';
            el(id).readOnly = !!draft?.confirmed;
        }

        status(
            draft
                ? (
                    draft.confirmed
                        ? '已确认并保存到本地'
                        : `来源：${draft.source || '演示数据'}，请审核后保存`
                )
                : '请先生成总结；修改讨论后需重新生成。'
        );
    }

    // 真实生成讨论总结
    el('generateSummaryBtn').onclick = async () => {

        if (generating) return;

        const room = T.state.room;

        if (!room) {
            alert('请先创建或加入协作房间。');
            return;
        }

        if (!room.cards?.length && !room.comments?.length) {
            alert('当前房间没有讨论内容，请先添加卡片或评论。');
            return;
        }

        const snapshot = JSON.stringify(room);
        const button = el('generateSummaryBtn');

        generating = true;
        button.disabled = true;

        status('正在调用真实 AI 模型，请稍候……');

        try {
            // 确保使用最新配置
            await saveConfig();

            const result = await request(
                '/api/ai/summary',
                {
                    room: JSON.parse(snapshot),

                    summary_type:
                        el('summaryType').value,

                    custom_prompt:
                        el('customPrompt').value,

                    experiment:
                        T.state.experiment || null
                }
            );

            // 防止生成期间讨论内容发生变化
            if (snapshot !== JSON.stringify(T.state.room)) {
                throw Error('生成期间讨论内容发生变化，请重新生成。');
            }

            for (const key of Object.keys(fields)) {
                if (typeof result[key] !== 'string') {
                    throw Error('AI 返回的总结数据格式不正确。');
                }
            }

            T.state.summary = {
                ...result,
                confirmed: false,
                generated_at: new Date().toISOString()
            };

            T.emit();

            status(
                '真实 AI 总结生成成功！请检查内容后确认保存。'
            );

        } catch (e) {
            status('生成失败：' + e.message);
        } finally {
            generating = false;
            button.disabled = false;
        }
    };

    // 复制总结
    el('copySummaryBtn').onclick = async () => {
        try {
            const text = Object.entries(fields)
                .map(([key, id]) =>
                    labels[key] + '\n' + el(id).value
                )
                .join('\n\n');

            await navigator.clipboard.writeText(text);

            status('总结已复制。');

        } catch {
            status('复制失败，请手动复制文本。');
        }
    };

    // 编辑总结
    el('editSummaryBtn').onclick = () => {
        if (!draft) {
            alert('请先生成总结。');
            return;
        }

        Object.values(fields).forEach(id => {
            el(id).readOnly = false;
        });

        draft.confirmed = false;

        T.save();

        status('当前处于编辑状态，修改后请确认保存。');
    };

    // 确认并保存
    el('saveSummaryBtn').onclick = () => {
        if (!draft) {
            alert('请先生成总结。');
            return;
        }

        const updated = {};

        for (const [key, id] of Object.entries(fields)) {
            updated[key] = el(id).value.trim();
        }

        if (!updated.summary) {
            alert('讨论摘要不能为空。');
            return;
        }

        Object.assign(draft, updated);

        draft.confirmed = true;
        draft.saved_at = new Date().toISOString();

        T.state.summary = draft;

        T.emit();

        status('总结已确认并保存到本地。');
    };

    // 修改后取消已确认状态
    Object.values(fields).forEach(id => {
        el(id).addEventListener('input', () => {
            if (draft) {
                draft.confirmed = false;
                status('存在未保存修改，请确认保存。');
            }
        });
    });

    document.addEventListener(
        'teamsync:change',
        display
    );

    loadConfig();
    display();
});
