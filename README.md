# 法式 108㎡

[进入在线漫游](https://wangzaier.github.io/french-108/) · [正午的雨窗](https://wangzaier.github.io/french-108/?room=window&time=noon&weather=rain) · [傍晚的客厅](https://wangzaier.github.io/french-108/?room=living&time=evening&weather=sunny) · [先看 22 张 Cycles 图册](https://wangzaier.github.io/french-108/?album=living)

这是一套用 Three.js、WebGPU 和 WGSL 实现的全屋建模与实时光线追踪实验。从客厅走到生活阳台，换一次天色，靠近玻璃看雨水汇合。也可以打开微风，或用手轻拉床上的针织毯。

近看细节可直接进入[咖啡机与餐边柜](https://wangzaier.github.io/french-108/?weather=cloudy&time=evening&room=table&detail=coffee)、[客厅边吊与筒灯](https://wangzaier.github.io/french-108/?weather=rain&time=noon&room=living&detail=soffit)或[阳台高柜](https://wangzaier.github.io/french-108/?weather=rain&time=noon&room=wash&detail=cabinet)。这些机位仍可自由走动，按 R 回到所在房间的默认视角。

[![正午，阳光穿过阳台和帘纱照进客厅](images/living.webp)](https://wangzaier.github.io/french-108/)

| [早晨的主卧](https://wangzaier.github.io/french-108/?room=main&weather=sunny&time=morning) | [傍晚的餐厅](https://wangzaier.github.io/french-108/?room=table&weather=rain&time=evening) |
| --- | --- |
| ![床品和衣柜上的斜阳](images/bedroom.webp) | ![橱柜灯与窗外的暮色](images/dining.webp) |
| [南窗一角](https://wangzaier.github.io/french-108/?room=cove&weather=sunny&time=morning) | [正午的雨窗](https://wangzaier.github.io/french-108/?room=window&weather=rain&time=noon) |
| ![披毯、茶杯与南窗](images/cove.webp) | ![雨珠折射山景和窗边光线](images/rain.webp) |

以上画面均从网页超清模式导出，缩小为 WebP 供预览。点机位名称可在对应天气下开始漫游。

## 怎么看

建议在有独立显卡、支持硬件 WebGPU 的桌面 Chrome 中打开。在线版首次进入会按设备读取数百 MB 的场景，建议连接 Wi-Fi。看到摇杆和房间选择器后即可行走。显存紧张时可选 [4K 材质](https://wangzaier.github.io/french-108/?materials=4k&quality=2) 或 [标准材质](https://wangzaier.github.io/french-108/?materials=standard&quality=1)。无可用 WebGPU 的设备可以直接看图册。

加载时可以点「先看图册」。图册底部显示进度，完成后点「进入漫游」即可到达当前图片的机位。直接从上方图册链接打开时，只在进入漫游后才开始加载三维场景。

网页版在浏览器允许时复用已接收的场景文件，完整高清场景会占用约 810 MB 缓存。在「画质与亮度」中点「清除模型缓存」可释放本项目的场景缓存，当前漫游可以继续。断网重试时，如果服务器支持范围请求且文件标识一致，会从中断处接收剩余字节。刷新页面后仅复用已完成的文件。

| 操作 | 键盘和鼠标 |
| --- | --- |
| 前后左右移动 | W A S D，按住 Shift 加速。点击地面可自动绕行，空格停止 |
| 环顾与变焦 | 拖动或方向键，滚轮变焦，Q 和 E 调整视点高度 |
| 选房和复位 | M 打开户型图，R 回到该房间默认机位 |
| 近看细节 | 户型图下方可跳到咖啡机、高柜、拉手、风口、筒灯、边吊或吊顶。进入后仍可移动、转头和切换天气 |
| 天气与时段 | T 打开菜单，独立选择晴天、阴天、雨天和早晨、正午、傍晚。点「到窗边」可看水珠 |
| 室内灯和微风 | L 切灯，B 切微风。室内灯独立于天气和时段 |
| 轻拉布面 | G 切换轻拉，或按住 Shift 拖动活动部分。松手后织物回落 |
| 保存画面 | P 导出无界面 PNG。等「画质与亮度」显示静态区域已细化时再拍，F 切换全屏 |

触屏支持摇杆、单指环顾、双指变焦和长按布面。雨滴允许暂停，系统设置减少动态效果时默认暂停。浏览器地址保留所选天气、时段和切换后的房间机位，便于分享。

## 图像如何生成

- **空间**　两间卧室、书房、客餐厅、玄关、过道、厨房、卫浴与两个封闭阳台共用一套三维坐标。按图中墙轴线估算，7.9 × 12.1 − 1.8 × 2.2 + 3.4 × 4.7 ≈ 107.61 ㎡。名称使用取整值，含两个封闭阳台，扣除退台和空调外机位。施工和产权面积以现场测绘为准。
- **时段**　按平面图上方为北的假设，采用一条冬季示例太阳轨迹。早晨东南 17.7°，正午正南 38.8°，傍晚西南 9.7°。三组间接光与实时日照方向、强度和阴影一起切换。阴天弱化直射，雨天以天空散射光为主。时段属于场景预设，不读取当前位置和实况天气。
- **玻璃和雨珠**　水珠位于六处外窗，按固定步长模拟撞击、合并、重力滑落与水痕。着色器计算光线穿过空气、玻璃和水滴曲面的折射、菲涅耳反射与全反射，返回室内的光线可与三角形 BVH 求交。远景采用环境贴图，不能走到室外。
- **混合渲染**　主视图采用光栅化。预计算的漫反射配合 WGSL 实时追踪的镜面反射、透射和局部间接光。停稳后逐帧细化，动态织物同步更新反射几何。主画面与光追缓冲区同尺寸，以屏幕物理像素为下限。超清在合适的视口使用超采样。「图册」由 Blender Cycles 离线渲染，画面固定。
- **材质**　支持 BC 压缩的桌面适配器可使用 11 组 8000 或 8192 像素的近景材质和最高 16384 × 8192 环境图。网页用有损 AVIF 传输高清材质，并用 WebGPU 重新编码为 BC7 和 BC4。细微纹理可能与原生包有差别。设备能力和主动选择可改变材质等级。
- **织物**　固定轨道、束带和支撑层约束了帘布与床品，20 片活动布面支持微风和局部拖动。形变叠加于预解算形状，家具与柜门保持固定。

## 本地运行

### 直接运行原生材质版

从 [Releases](https://github.com/WangZaier/french-108/releases/tag/v1.0.0) 下载同一版本的四份 `French108-Original-1of4.zip` 至 `French108-Original-4of4.zip`，解压到同一个位置，合并为一个 `French108` 目录。安装 Node.js 24 后进入该目录，双击 `Start-108.cmd` 或运行 `node serve.mjs`，打开 [本地原生版](http://127.0.0.1:43506/)。四个压缩包内的文件互补，无需安装 npm 依赖。请保留 `web` 下的相对路径。

### 从源码运行 Pages 版

准备 Node.js 24、Git 和 GitHub CLI。也可以直接下载 [场景包](https://github.com/WangZaier/french-108/releases/download/v1.0.0/French108-WebScene.zip) 并手动解压到仓库根目录，得到 `web/house` 和 `web/album`。

```sh
git clone https://github.com/WangZaier/french-108.git
cd french-108
gh release download v1.0.0 --repo WangZaier/french-108 --pattern French108-WebScene.zip
unzip -q French108-WebScene.zip
npm ci
npm run build
npm start
```

Windows PowerShell 可用 `Expand-Archive -LiteralPath French108-WebScene.zip -DestinationPath .` 代替 unzip。打开 [本地网页版](http://127.0.0.1:43108/)。不要直接以 file 协议打开 HTML。服务只在本机回环地址监听，按 Ctrl+C 退出。

网页场景包 SHA-256 为 `c7b80106e67372aa12c8850143f866dea7c5677675a85dc42ce02c6526ca431f`。GitHub Pages 工作流从版本附件读取并校验场景包。

### 在本地检视细节

运行当前工作副本后，可直接查看[餐边柜咖啡机](http://127.0.0.1:43108/?weather=cloudy&time=evening&room=table&detail=coffee)、[客厅整排筒灯](http://127.0.0.1:43108/?weather=rain&time=noon&room=living&detail=soffit)和[盥洗镜中的灯](http://127.0.0.1:43108/?weather=rain&time=noon&room=vanity&detail=mirror)。比较光照时固定天气、时间、灯光和曝光，在「画质与亮度」中等到静态区域细化结束再保存。原图册仍保留原有的 Cycles 离线画面。

在线版和本地精修版共用 v1.0.0 的房间几何。随源码提供的 `web/joinery-v1.bin` 记录五金安装位置、原网格替换范围和光照修正。如需重新生成这份文件，在仓库根目录用装有 NumPy 和 SciPy 的 Python 3.11 或更高版本运行 `python tools/make_finish.py`，输入来自解压好的 `web/house`。另一个文件 `web/counter-v1.bin` 存储餐边柜的两组 Cycles 入射光，随窗外亮度和室内灯独立变化。常规构建不需要 Python 或 Blender。

v1.0.0 的原生包自带当时的客户端。要用原生材质检视新代码，先运行 `npm run build:original`，将当前 `web` 下的 `walk.js`、`index.html`、`interior.css`、`joinery-v1.bin` 和 `counter-v1.bin` 一起复制到原生包的 `French108/web`，保留原生包内的 `house`。两个构建命令默认都写入 `web/walk.js`，切回网页版前再运行 `npm run build`。

### 可选的 Cycles 对照与灯光重算

[餐边柜工具](tools/counter/)从网页发布的三角形、贴图、灯位和新咖啡机构建餐厅局部场景。取景沿用漫游中的咖啡机相机，按 2560 × 1215 的视口导出 3840 × 1823。窗外入射光、灯源形状、材质节点和周围房间的反弹光经过重建。适合比较反射、接触阴影与材质，无法据此量化两种引擎的整体差异。

在仓库根目录执行以下命令。示例中的 `blender` 指本机 Blender 5.2 的可执行文件。工程和中间数据写入 `.local/cycles`。如果已经手工编辑过同名工程，先另存再运行带 `--save` 的命令。

```sh
node tools/counter/export.mjs
blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P tools/counter/render.py -- dining-coffee --width 3840 --samples 384 --save
```

查看生成的 `dining-coffee.png` 或打开同目录下的 `coffee-reference.blend`。如需重新计算餐边柜光照，继续执行以下命令。

```sh
blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P tools/counter/render.py -- probe
blender -b --factory-startup --disable-autoexec .local/cycles/coffee-reference.blend --python-exit-code 1 -P tools/counter/receivers.py
python tools/counter/convolve.py
```

这三步分别采集机身附近的六向入射光、烘焙台面与背板的漫射照度、按粗糙度预过滤并打包。室内灯与窗光分开存储。检查后再将 `.local/cycles/counter-v1.bin` 复制到 `web/`，并同步更新 [加载地址](src/counter-light.js) 和 [页面脚本](web/index.html) 的缓存版本。运行中的网页会根据光线方向和实际交点查询这些数据。新机位、开关灯和天气变化仍由 WebGPU 实时渲染。

## 源码入口

| 文件 | 用途 |
| --- | --- |
| [src/main.js](src/main.js)、[src/view.js](src/view.js)、[src/paths.js](src/paths.js) | 漫游、选房、相机和画面导出 |
| [src/gpu.js](src/gpu.js)、[src/gloss.js](src/gloss.js)、[src/daylight.js](src/daylight.js) | WebGPU 调度、光线求交、投影、曝光和显示 |
| [src/joinery.js](src/joinery.js)、[src/fitting-rays.js](src/fitting-rays.js)、[tools/make_finish.py](tools/make_finish.py) | 实体五金、天花开孔、光追网格和表面光照 |
| [src/espresso.js](src/espresso.js)、[src/counter-light.js](src/counter-light.js) | 咖啡机几何与材质、餐边柜天空光和灯光的方向采样 |
| [src/climate.js](src/climate.js)、[src/sun.json](src/sun.json) | 天空、直射光和间接光的组合 |
| [src/water.js](src/water.js)、[src/raindrop.js](src/raindrop.js) | 窗面水滴模拟和光学着色 |
| [src/dynamics.js](src/dynamics.js)、[src/refit.js](src/refit.js)、[src/touch.js](src/touch.js) | 布面模拟、动态加速结构与交互 |
| [src/load.js](src/load.js)、[src/online.js](src/online.js)、[src/loom.js](src/loom.js) | 流式资源读取、GPU 转码和原生材质装载 |

仓库公开交互渲染源码与运行用场景，未分发原始 CAD、制作工程或原始参考图。[素材来源](SOURCES.md) · [Three.js 许可](THREE-LICENSE.txt)
