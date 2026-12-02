# 小组协作规范

A：feature/backend；B：feature/reliability；C：feature/frontend。

1. 开始工作前同步 main，进入自己的开发分支。
2. 每完成一个功能及时提交，描述具体变更。
3. 接口字段或跨模块文件变更先沟通，再更新契约。
4. 独立验证后发起 PR 到 main，说明功能、验证结果和限制。
5. 由其他成员检查后合并，再同步各开发分支。

B 主责 frontend/js/reliable_sender.js、reconnect_sync.js、network_simulator.js。C 不重复实现重试逻辑。服务端幂等由 A 编写，A/B 共同验收。不要提交 API 密钥、本地数据库或依赖环境。
