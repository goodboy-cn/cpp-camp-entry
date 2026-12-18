# C++ 冲关营 · 固定入口

这是一个指路牌页面：打开后会自动跳到「C++ 冲关营」当前的外网地址。

真正运行网站的是家里的那台 Windows 电脑，由 `service_supervisor.py` 启动本地服务并建立 Cloudflare 临时隧道；每次隧道地址变化，它会更新本仓库的 `latest.json`。

固定入口：<https://goodboy-cn.github.io/cpp-camp-entry/>
