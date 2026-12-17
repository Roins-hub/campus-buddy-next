from mcp.server.fastmcp import FastMCP

from . import __version__

mcp = FastMCP(
    "campus-connector",
    instructions=(
        "校园搭子校园连接器，向智能体提供门户通知、教务课表与学工请假余额查询。"
        "当前为占位实现，返回结构化的示例数据。"
    ),
)


@mcp.tool()
def portal_search_notices(keyword: str, limit: int = 5) -> dict[str, object]:
    """按关键词检索校园门户通知。"""
    # TODO: 接入校园门户登录与通知检索
    return {
        "stub": True,
        "tool": "portal_search_notices",
        "keyword": keyword,
        "limit": limit,
        "items": [],
    }


@mcp.tool()
def jwxt_get_schedule(week: int = 1) -> dict[str, object]:
    """查询指定教学周的课表。"""
    # TODO: 接入教务系统课表接口
    return {
        "stub": True,
        "tool": "jwxt_get_schedule",
        "week": week,
        "courses": [],
    }


@mcp.tool()
def xg_get_leave_balance() -> dict[str, object]:
    """查询学工系统的请假额度。"""
    # TODO: 接入学工系统请假额度接口
    return {
        "stub": True,
        "tool": "xg_get_leave_balance",
        "remaining_days": None,
    }


def main() -> None:
    # 以 stdio 方式运行，由桌面端或 MCP 客户端作为子进程拉起
    mcp.run(transport="stdio")


if __name__ == "__main__":
    main()
