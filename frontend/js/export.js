document.addEventListener('DOMContentLoaded', () => {
    'use strict';

    const T = window.TeamSync;
    const button = T?.el?.('exportBtn');
    const status = T?.el?.('exportStatus');

    if (!button) {
        console.error('TeamSync: 未找到 exportBtn。');
        return;
    }

    function showStatus(message, isError = false) {
        if (status) {
            status.textContent = message;
            status.dataset.state = isError ? 'error' : 'success';
        } else {
            alert(message);
        }
    }

    function markdownText(value) {
        return String(value ?? '').trim();
    }

    function escapeHeading(value) {
        return String(value ?? '').replace(/[\\`*_{}\[\]<>#|]/g, '\\$&');
    }

    function localDate() {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    }

    function buildReport(room, summary) {
        const cards = Array.isArray(room.cards) ? room.cards : [];
        const comments = Array.isArray(room.comments) ? room.comments : [];

        const voteLines = cards.map(card => {
            const count = Number.isFinite(Number(card.vote_count))
                ? Number(card.vote_count)
                : (Array.isArray(card.votes) ? card.votes.length : 0);

            return `- ${String(card.text ?? '').replace(/\r?\n/g, ' ').trim()}：${count} 票`;
        });

        const commentLines = comments.map(comment => {
            const author = comment.author || comment.author_name || '未注明发言者';
            return `- **${author}：** ${String(comment.text ?? '').replace(/\r?\n/g, ' ').trim()}`;
        });

        const savedAt = summary.saved_at
            ? new Date(summary.saved_at).toLocaleString()
            : '未记录';

        return [
            `# ${escapeHeading(room.name || 'TeamSync')} 讨论成果报告`,
            '',
            `- 房间：${escapeHeading(room.name || '未命名房间')}`,
            `- 房间码：${escapeHeading(room.id || '未记录')}`,
            `- 总结来源：${escapeHeading(summary.source || '未注明')}`,
            `- 模型：${escapeHeading(summary.model || '未注明')}`,
            `- 保存时间：${savedAt}`,
            '',
            '## 一、讨论摘要',
            '',
            markdownText(summary.summary) || '暂无内容',
            '',
            '## 二、最终结论',
            '',
            markdownText(summary.conclusions) || '暂无内容',
            '',
            '## 三、投票结果',
            '',
            ...(voteLines.length ? voteLines : ['暂无投票记录']),
            '',
            '## 四、待办事项',
            '',
            markdownText(summary.todos) || '暂无内容',
            '',
            '## 五、风险提示',
            '',
            markdownText(summary.risks) || '暂无内容',
            '',
            '## 附：讨论评论',
            '',
            ...(commentLines.length ? commentLines : ['暂无评论记录']),
            ''
        ].join('\n');
    }

    button.addEventListener('click', () => {
        try {
            const room = T.state?.room;
            const summary = T.state?.summary;

            if (!room) {
                showStatus('导出失败：请先创建或加入协作房间。', true);
                return;
            }

            if (!summary || summary.confirmed !== true) {
                showStatus('导出失败：请先生成总结，并点击“确认并保存”。', true);
                return;
            }

            const report = buildReport(room, summary);
            const blob = new Blob(['\uFEFF', report], {
                type: 'text/markdown;charset=utf-8'
            });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            const filename = `TeamSync_讨论成果报告_${localDate()}.md`;

            link.href = url;
            link.download = filename;
            link.style.display = 'none';
            document.body.appendChild(link);
            link.click();
            link.remove();

            window.setTimeout(() => URL.revokeObjectURL(url), 1500);
            showStatus(`已触发下载：${filename}。请在浏览器“下载”列表或“下载”文件夹中查看。`);
        } catch (error) {
            console.error('TeamSync Markdown 导出失败：', error);
            showStatus(`导出失败：${error?.message || '浏览器未能创建下载文件，请重试。'}`, true);
        }
    });
});
