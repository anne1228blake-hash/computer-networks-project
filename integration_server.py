
"""Local integration entry: keep A backend unchanged, serve C from same origin."""

from fastapi import Request
from fastapi.responses import JSONResponse
from ai import summary_service as ai
from pathlib import Path
from fastapi.staticfiles import StaticFiles
from backend.main import app


# ==============================
# AI 配置读取
# ==============================

@app.get("/api/ai/config")
def get_ai_config():
    return ai.public_config()


# ==============================
# AI 服务接口
# ==============================

@app.post("/api/ai/{action}")
def handle_ai_request(action: str, data: dict, request: Request):

    origin = request.headers.get("origin")

    if origin and origin != str(request.base_url).rstrip("/"):
        return JSONResponse(
            {"error": "不允许跨站请求"},
            status_code=403
        )

    try:

        # 保存配置
        if action == "config":
            return ai.save_config(data)

        # 获取模型列表
        elif action == "models":
            return ai.get_models()

        # 测试 API 连接
        elif action == "test":

            config = ai.config_snapshot()

            reply = ai.complete(
                config,
                "你是一个简短回复测试助手。",
                "请只回复：TeamSync AI 连接成功。"
            )

            return {
                "ok": True,
                "model": config["model"],
                "protocol": config["protocol"],
                "reply": reply
            }

        # 生成 AI 总结
        elif action == "summary":

            return ai.generate_summary(
                room=data.get("room", data),
                demo=data.get("demo") is True,
                summary_type=data.get(
                    "summary_type", "discussion"
                ),
                custom_prompt=data.get("custom_prompt", ""),
                experiment=data.get("experiment")
            )

        return JSONResponse(
            {"error": "接口不存在"},
            status_code=404
        )

    except (ValueError, TypeError) as e:

        return JSONResponse(
            {"error": str(e)},
            status_code=400
        )

    except Exception:

        return JSONResponse(
            {"error": "AI 服务调用失败，请检查配置"},
            status_code=502
        )


# ==============================
# 前端静态页面（必须放在 API 路由之后）
# ==============================

app.mount(
    "/",
    StaticFiles(
        directory=Path(__file__).resolve().parent / "frontend",
        html=True
    ),
    name="frontend"
)


# ==============================
# 启动服务
# ==============================

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=8000
    )
