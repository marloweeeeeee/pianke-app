# 地点与隐私

不开通任何外部地图服务，也可以用「足迹」看自己的记录分布。片刻自带陆地轮廓和城市名称。点「地点」才会向浏览器申请定位。拒绝定位后仍可搜索城市。

选择地点后，发布的记录只显示地名，数据文件中还保存精确坐标。照片本身也可能带有位置。分享导出文件前请先检查。

## 需要更详细的地图吗？

|想做什么|启用哪项服务|会发送什么|
|---|---|---|
|查附近的店铺或搜索具体地点|高德 Web 服务|授权定位后，坐标经服务器发送给高德查询附近，即使最后没有发布。提交搜索时发送关键词。|
|在足迹里看道路和地名|天地图|主动切换在线底图后，天地图收到当前视野对应的图块编号，可推断大致区域。|

两项都可单独启用。切回离线底图会停止新的在线图块请求。密钥由服务器保管，页面不加载地图供应商的脚本。离线导出页不会请求这些服务。

## 配置方法

如果按[服务器指南](../deploy/README.md)安装，用 `sudoedit /etc/pianke-maps.conf` 创建文件。只写需要的那一行，把示例值换成服务商提供的密钥。

~~~text
AMAP_WEB_SERVICE_KEY=你的高德Web服务密钥
TIANDITU_BROWSER_KEY=你的天地图密钥
~~~

执行 `sudo chmod 600 /etc/pianke-maps.conf`，再执行 `sudo systemctl restart pianke`。重新打开页面即可。要停用某项服务，删除相应配置行后重启。

先确认供应商许可、服务器代理权限、域名与出口 IP 限制、额度、署名和适用的审图要求。不要在日志中记录查询正文、坐标、图块参数或密钥。

## 数据来源与更新

离线地图采用 Natural Earth 的公共领域数据，详见[使用条款](https://www.naturalearthdata.com/about/terms-of-use/)。小比例尺数据有概括误差，地名、译名和点位可能不准确，不用于导航、边界判断或精确定位。数据更新在开发机离线构建阶段进行，运行中不向数据源请求资源。

- [陆地轮廓](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_land.geojson) 直接保存为 web/public/assets/land.json。源文件 SHA-256 为 `9e0729ee253ca7d7a5c4ae9395fb1902264c5377c52e224d13dd85010e2835d9`。
- [城市点](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_10m_populated_places.geojson) 源文件 SHA-256 为 `9b8e3de09048ef00dfc70357dbb9fa324493f214b5e0ae4daf1aa79a8d10116b`。运行 `python3 scripts/cities.py < ne_10m_populated_places.geojson > web/public/assets/cities.json` 提取显示优先级、地名、拉丁名、纬度、经度。上游主分支会变化，更新须复核来源和摘要。
- [Leaflet](../web/public/assets/leaflet-LICENSE.txt) 负责地图展示。片刻保存 WGS-84 坐标，查询高德时用 [gcoord](../web/public/assets/gcoord-LICENSE.txt) 转换。地图仅用于回看日记，不用于导航或测绘。
