# 地点与隐私

不开通任何外部地图服务，也可以用「足迹」看自己的记录分布。片刻自带陆地轮廓和城市名称。点「地点」才会向浏览器申请定位。拒绝定位后仍可搜索城市。

选择地点后，发布的记录只显示地名，数据文件中还保存精确坐标。照片本身也可能带有位置。分享导出文件前请先检查。

## 需要更详细的地图吗？

|想做什么|启用哪项服务|会发送什么|
|---|---|---|
|查附近的店铺或搜索具体地点|高德 Web 服务|授权定位后，坐标经服务器发送给高德查询附近，即使最后没有发布。提交搜索时发送关键词。|
|在足迹里看道路和地名|天地图|浏览器直连天地图 WMTS 请求 vec 底图和 cva 注记。天地图可见访问 IP、站点来源及图块编号，可推断查看区域。|

两项都可单独启用。切回离线底图会停止新的在线图块请求。高德密钥仅留在服务器。天地图浏览器端密钥仅通过已登录的会话接口下发，页面不加载地图供应商的脚本。离线导出页不会请求这些服务。

## 配置方法

**升级前**，若 TIANDITU_BROWSER_KEY 存放的是服务端密钥，请先移除或换成浏览器端密钥，再启动新版。该值会下发给已登录浏览器。

天地图可能拦截部分海外服务器的出口 IP。片刻默认使用离线轮廓，点「使用天地图」后才由浏览器直接取图，能否加载取决于设备网络。需要在线底图时，在天地图控制台创建「浏览器端」应用，域名白名单只填实际站点域名（如 journal.example.org，不含协议、路径和端口），将密钥填入 TIANDITU_BROWSER_KEY。未配置时不显示按钮。

天地图使用 CGCS2000，在日记地图尺度与库中的 WGS-84 近似对齐，标记不做偏移转换。

如果按[服务器指南](../deploy/README.md)安装，用 `sudoedit /etc/pianke-maps.conf` 创建文件。只写需要的那一行，把示例值换成服务商提供的密钥。

~~~text
AMAP_WEB_SERVICE_KEY=你的高德Web服务密钥
TIANDITU_BROWSER_KEY=你的天地图浏览器端密钥
~~~

执行 `sudo chmod 600 /etc/pianke-maps.conf`，再执行 `sudo systemctl restart pianke`。重新打开页面即可。要停用某项服务，删除相应配置行后重启。

先确认供应商许可、服务器代理权限、域名与出口 IP 限制、额度、署名和适用的审图要求。不要在日志中记录查询正文、坐标、图块参数或密钥。

## 数据来源与更新

离线地图采用 Natural Earth 的公共领域数据，详见[使用条款](https://www.naturalearthdata.com/about/terms-of-use/)。小比例尺数据有概括误差，地名、译名和点位可能不准确，不用于导航、边界判断或精确定位。数据更新在开发机离线构建阶段进行，运行中不向数据源请求资源。

- [陆地轮廓](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_land.geojson) 直接保存为 web/public/assets/land.json。源文件 SHA-256 为 `9e0729ee253ca7d7a5c4ae9395fb1902264c5377c52e224d13dd85010e2835d9`。
- [城市点](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_10m_populated_places.geojson) 源文件 SHA-256 为 `9b8e3de09048ef00dfc70357dbb9fa324493f214b5e0ae4daf1aa79a8d10116b`。运行 `python3 scripts/cities.py < ne_10m_populated_places.geojson > web/public/assets/cities.json` 提取显示优先级、地名、拉丁名、纬度、经度。上游主分支会变化，更新须复核来源和摘要。
- [Leaflet](../web/public/assets/leaflet-LICENSE.txt) 负责地图展示。片刻保存 WGS-84 坐标，查询高德时用 [gcoord](../web/public/assets/gcoord-LICENSE.txt) 转换。地图仅用于回看日记，不用于导航或测绘。
