# 足迹的地图与隐私

足迹用于回看大致分布。浏览器加载本实例内嵌的世界陆地轮廓和 7,342 个地名点，配合 Leaflet 1.9.4 完成缩放、拖动与按像素聚合。地图模块按需加载。点地图数字在下方阅读对应动态。若地图资源不可用，可从全局搜索的地点筛选查找原文。v0.4 采用统一试用包，暂未提供带外部供应商的独立构建。

打开编辑器不会定位。点「地点」向系统申请一次定位。无高德时，显示当前位置和 50 公里内的离线城市中心，支持离线城市搜索。有高德时按下方规则查附近。点选即带回编辑器，发布才写入记录。取消不会改变之前选中的地点。动态和引用只显示名称，数据库、导出和快照仍有精确坐标。原件可能包含 EXIF 信息。

## 数据来源与更新

[使用条款](https://www.naturalearthdata.com/about/terms-of-use/)为公共领域。小比例尺数据有概括误差，地名、译名和点位可能不准确，不用于导航、边界判断或精确定位。数据更新在开发机离线构建阶段进行，运行中不向数据源请求资源。

- [陆地轮廓](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_110m_land.geojson) 直接保存为 web/public/assets/land.json。源文件 SHA-256 为 `9e0729ee253ca7d7a5c4ae9395fb1902264c5377c52e224d13dd85010e2835d9`。
- [城市点](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_10m_populated_places.geojson) 源文件 SHA-256 为 `9b8e3de09048ef00dfc70357dbb9fa324493f214b5e0ae4daf1aa79a8d10116b`。运行 `python3 scripts/cities.py < ne_10m_populated_places.geojson > web/public/assets/cities.json` 提取显示优先级、地名、拉丁名、纬度、经度。上游主分支会变化，更新须复核来源和摘要。
- [Leaflet 许可](../web/public/assets/leaflet-LICENSE.txt) 随试用包保留。删除地图时可移除 web/src/map.tsx、底图数据及 Leaflet 相关依赖，保留地点筛选、搜索、坐标存储与音频功能。

## v0.9.1 可选在线能力

若配置高德，点「地点」并定位成功后，坐标会通过本站发送至高德查附近，即使最终没有发布。只有提交搜索才发送关键词。拒绝定位后仍可搜。关闭弹窗不会撤销已发出的请求。主动切换「使用天地图」后，当前视图和拖动缩放范围对应的图块编号会传至天地图，能反映大致位置。切回离线即可停止发起新图块请求。离线 ZIP 不会向这些服务发送数据。

V2 的地点搜索由高德 Web 服务提供，在线底图使用天地图 vec_w、cva_w，片刻沿用这两项服务。地图聚合继续在本机用 Leaflet 完成，不在私密日记页面执行第三方 JS SDK。配置提取可保留 AMAP_JS_API_KEY、AMAP_JS_SECURITY_CODE，运行时不使用它们。gcoord 1.0.7（MIT）仅用于高德查询边界的 WGS-84 与 GCJ-02 转换。天地图使用 Web Mercator 图块，CGCS2000 与 WGS-84 在日记展示尺度近似对齐，不用于测绘。

两家服务通过同源鉴权代理访问，前端只接收可用状态、结果与图块。反代日志应关闭或脱敏图块参数，勿记录搜索正文。上线前须由部署者确认授权用途、服务端出口 IP、域名、额度、图层署名和适用的审图要求。浏览器专用密钥未必支持代理，不能承诺旧配置可直接沿用。未授权时保持离线。
