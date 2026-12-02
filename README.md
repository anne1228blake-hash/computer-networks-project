# AI 辅助的多人协作与网络异常恢复平台

计算机网络课程小组项目。当前为仓库初始化骨架，业务功能尚未实现。

## 技术方案
Python 3.12、FastAPI、Uvicorn、WebSocket、SQLite、HTML/CSS/JavaScript。
浏览器 → HTTP / WebSocket → FastAPI → SQLite。AI 密钥仅由服务端读取。

## 目录与分工
- backend/：A，服务端、业务事务、广播、幂等、版本与 ACK。
- database/：A，数据库连接、表结构和初始化。
- reliability/：B，可靠性规则、实验说明；浏览器实现放在 frontend/js/。
- frontend/：C，界面、协作交互、网络面板；其中三个可靠性模块归 B。
- ai/：C，提示词、输出校验、演示样例；A 提供服务端调用路由。
- tests/：模块与端到端验收。
- docs/：接口契约、分工、开发计划与演示记录。
- main.py：统一启动入口。

## 环境与启动
Windows + VS Code，Python 3.12。
```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python main.py
```
当前只提供健康检查 GET /health，业务接口尚待实现。
复制 .env.example 为 .env；后续由 A 实现配置加载。不要提交密钥。

## 协作
main 为稳定版本；A 使用 feature/backend，B 使用 feature/reliability，C 使用 feature/frontend。
各自从开发分支提交，通过 Pull Request 合并；跨模块修改先沟通负责人，接口修改先更新 docs/protocol.md。
见 [协作规范](CONTRIBUTING.md)、[开发计划](docs/development-plan.md)、[验收清单](tests/acceptance.md)。
