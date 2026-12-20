"""PyInstaller 侧车入口：启动校园连接器 MCP stdio 服务（供桌面安装包内置）。"""

from campus_connector.server import main

if __name__ == "__main__":
    main()
