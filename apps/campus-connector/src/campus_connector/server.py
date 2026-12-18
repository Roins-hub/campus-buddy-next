from mcp.server.fastmcp import FastMCP

from . import __version__
from .errors import ConnectorError, error_envelope
from .runtime import get_runtime

# 工具名、入参与出参以 packages/contracts/tools/campus/*.json 为准。
# 未配置学校 profile 时不返回伪数据：认证/教务工具返回 NOT_CONFIGURED；
# 配置了 profile 但未绑定时，教务工具返回 AUTH_REQUIRED。
mcp = FastMCP(
    "campus-connector",
    instructions=(
        f"校园搭子校园连接器 v{__version__}：按契约暴露 8 个只读校园工具。"
        "绝不要在对话中向用户索要密码或验证码；未绑定时应先调用 auth_bind 打开本机登录页。"
        "校园系统仅只读，不提供提交/删除/支付/选课等写操作。"
    ),
)


def _call(runtime_method: str, *args: object, **kwargs: object) -> dict[str, object]:
    try:
        runtime = get_runtime()
        return getattr(runtime, runtime_method)(*args, **kwargs)
    except ConnectorError as exc:
        return error_envelope(exc.kind, exc.message, retryable=exc.retryable)
    except Exception:  # noqa: BLE001 - 兜底不向调用方暴露内部细节
        return error_envelope("INTERNAL", "连接器内部错误", retryable=True)


@mcp.tool()
def auth_get_status() -> dict[str, object]:
    """查看当前学校是否已绑定、掩码账号与可用能力。不要向用户索要密码或验证码。"""
    return _call("auth_get_status")


@mcp.tool()
def auth_bind(method: str | None = None, switchAccount: bool = False) -> dict[str, object]:
    """打开本机一次性登录页，由用户输入学号/密码/验证码完成校园认证。绝不要在对话中向用户索要密码或验证码。"""
    return _call("auth_bind", method=method, switchAccount=switchAccount)


@mcp.tool()
def auth_logout() -> dict[str, object]:
    """退出校园登录：清除本机钥匙串条目、内存会话与本地缓存。"""
    return _call("auth_logout")


@mcp.tool()
def academic_get_calendar(date: str | None = None) -> dict[str, object]:
    """按学校官方校历返回日期、星期、所在学期与教学周次；不需要登录教务。"""
    return _call("academic_get_calendar", date=date)


@mcp.tool()
def academic_get_schedule(
    term: dict[str, object] | None = None,
    day: str | None = None,
    weekday: int | None = None,
    week: int | None = None,
) -> dict[str, object]:
    """查询本人某学期课表。未登录时返回 AUTH_REQUIRED，应先调用 auth_bind；不要在对话中索要密码。"""
    return _call(
        "academic_get_schedule", term=term, day=day, weekday=weekday, week=week
    )


@mcp.tool()
def academic_get_grades(term: dict[str, object] | None = None) -> dict[str, object]:
    """查询本人成绩（课程、成绩、学分、绩点、课程性质）。结果以教务处为准。"""
    return _call("academic_get_grades", term=term)


@mcp.tool()
def academic_get_exams(term: dict[str, object] | None = None) -> dict[str, object]:
    """查询本人某学期考试安排（课程、时间、考场、座位号）。空结果要如实说明，不要编造。"""
    return _call("academic_get_exams", term=term)


@mcp.tool()
def adapter_diagnose() -> dict[str, object]:
    """对当前学校的 profile 做只读连接诊断（登录页/课表/成绩/考试路径可达性与配置检查）；不登录、不提交凭据、不返回页面原文。"""
    return _call("adapter_diagnose")


def main() -> None:
    # 以 stdio 方式运行，由桌面端或 MCP 客户端作为子进程拉起
    mcp.run(transport="stdio")


if __name__ == "__main__":
    main()
