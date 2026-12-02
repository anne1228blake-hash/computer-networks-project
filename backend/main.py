"""A：FastAPI 应用入口。当前仅提供健康检查。"""
from fastapi import FastAPI

app = FastAPI(title="AI Collaboration Platform")

@app.get("/health")
def health():
    return {"status": "ok", "stage": "scaffold"}
