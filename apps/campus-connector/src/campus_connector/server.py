from mcp.server.fastmcp import FastMCP

from . import __version__

# 工具名、入参与出参以 packages/contracts/tools/campus/*.json 为准；
# 当前为骨架占位实现：不访问任何真实校园系统，也不读取或接收任何凭据。
mcp = FastMCP(
    "campus-connector",
    instructions=(
        f"校园搭子校园连接器（骨架占位 v{__version__}）：按契约暴露 7 个只读校园工具，"
        "尚未加载学校 profile、尚未接入真实校园系统。"
        "绝不要在对话中向用户索要密码或验证码；未绑定时应先调用 auth_bind 打开本机登录页。"
    ),
)

_ERROR_NOT_CONFIGURED = {
    "kind": "NOT_CONFIGURED",
    "message": "骨架占位：尚未加载学校 profile，也未接入真实校园系统",
    "retryable": False,
}


def _not_configured() -> dict[str, object]:
    return {"ok": False, "error": dict(_ERROR_NOT_CONFIGURED)}


@mcp.tool()
def auth_get_status() -> dict[str, object]:
    """查看当前学校是否已绑定、掩码账号与可用能力。不要向用户索要密码或验证码。"""
    return {"ok": True, "data": {"bound": False, "capabilities": [], "loginPending": False}}


@mcp.tool()
def auth_bind(method: str | None = None, switchAccount: bool = False) -> dict[str, object]:
    """打开本机一次性登录页，由用户输入学号/密码/验证码完成校园认证（占位：尚未实现绑定页）。"""
    return _not_configured()


@mcp.tool()
def auth_logout() -> dict[str, object]:
    """退出校园登录：清除本机钥匙串条目、内存会话与本地缓存。"""
    return {"ok": True}


@mcp.tool()
def academic_get_calendar(date: str | None = None) -> dict[str, object]:
    """按学校官方校历返回日期、星期、所在学期与教学周次（占位：尚未加载学校校历）。"""
    return _not_configured()


@mcp.tool()
def academic_get_schedule(
    term: dict[str, object] | None = None,
    day: str | None = None,
    weekday: int | None = None,
    week: int | None = None,
) -> dict[str, object]:
    """查询本人某学期课表（占位：尚未接入教务系统）。未登录时返回 AUTH_REQUIRED。"""
    return _not_configured()


@mcp.tool()
def academic_get_grades(term: dict[str, object] | None = None) -> dict[str, object]:
    """查询本人成绩（占位：尚未接入教务系统）。结果以教务处为准。"""
    return _not_configured()


@mcp.tool()
def academic_get_exams(term: dict[str, object] | None = None) -> dict[str, object]:
    """查询本人某学期考试安排（占位：尚未接入教务系统）。空结果需如实说明。"""
    return _not_configured()


def main() -> None:
    # 以 stdio 方式运行，由桌面端或 MCP 客户端作为子进程拉起
    mcp.run(transport="stdio")


if __name__ == "__main__":
    main()
