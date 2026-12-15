# 第三方材料与对应源码

片刻原创代码按 GNU Affero General Public License version 3 only 授权，详见 LICENSE。程序不提供担保。第三方材料保留原许可。运行修改版并允许远程交互时，请保留显著的对应源码获取途径，提供实际部署版本及构建所需文件。

- Go 版本与模块由 go.mod、go.sum 记录。打包时从两个 Linux 目标的实际依赖收集许可，包含 Go 工具链的许可与 modernc 组件附带声明。
- 浏览器依赖见 package.json 和 pnpm-lock.yaml。分发包收录 React、React DOM、Scheduler、TanStack Query、Leaflet、Lucide、lightbox、exifr、gcoord、heic-to 的许可。开发工具不随程序分发。
- HEIF 解码组件含 LGPL 材料。具体版本、上游源码、构建及替换说明见 [HEIF 声明](web/public/assets/heic-LICENSE.txt)。允许为修改和调试该组件进行逆向分析。
- 本地字体见 [SIL OFL](web/public/assets/fonts/OFL.txt)。Natural Earth 数据来源与重建见[地图说明](docs/map-data.md)。合成测试素材见[生成方法](tests/fixtures/README.md)。
- 运行 deploy/package.sh 会生成 source.tar.gz 及 licenses 目录。修改或新增源码后需同步 scripts/source-files.txt 并验证归档可独立构建。不得将真实配置、私钥或数据文件加入源码清单。
