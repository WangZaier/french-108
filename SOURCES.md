# 法式 108㎡ · 素材来源

## 设计依据

- 房间、门洞和吊顶依据平面布置与顶面布置复建。家具、陈设、花砖和光照按参考图重新设计。
- 分发内容为重新构建的场景、渲染程序和画面，未附原始图纸或全景切片。

## 模型、实拍纹理与光照

下面列出的资源来自 Poly Haven。参见 [CC0 说明](https://polyhaven.com/license)。

| 用途 | 名称 | 署名 |
|---|---|---|
| 环境光与窗外远景 | [Kloofendal Overcast](https://polyhaven.com/a/kloofendal_overcast) | Poly Haven |
| PBR 表面 | [American Walnut Veneer](https://polyhaven.com/a/american_walnut_veneer) | Jenelle van Heerden |
| PBR 表面 | [Brown Leather](https://polyhaven.com/a/brown_leather) | Rob Tuytel |
| PBR 表面 | [Clay Plaster](https://polyhaven.com/a/clay_plaster) | Amal Kumar |
| PBR 表面 | [Marble 01](https://polyhaven.com/a/marble_01) | Rob Tuytel |
| PBR 表面 | [Oak Veneer 01](https://polyhaven.com/a/oak_veneer_01) | Jenelle van Heerden |
| PBR 表面 | [White Plaster 02](https://polyhaven.com/a/white_plaster_02) | Rob Tuytel |
| PBR 表面 | [Rough Linen](https://polyhaven.com/a/rough_linen) | colormass、Rico Cilliers |
| PBR 表面 | [Cotton Jersey](https://polyhaven.com/a/cotton_jersey) | colormass、Rico Cilliers |
| PBR 表面 | [Poly Wool Herringbone](https://polyhaven.com/a/poly_wool_herringbone) | colormass、Rico Cilliers |
| PBR 表面 | [Knitted Fleece](https://polyhaven.com/a/knitted_fleece) | colormass、Rico Cilliers |
| PBR 表面 | [Terry Cloth](https://polyhaven.com/a/terry_cloth) | colormass、Rico Cilliers |
| 模型与配套材质 | [Ceramic Vase 01](https://polyhaven.com/a/ceramic_vase_01) | James Ray Cock |
| 模型与配套材质 | [Ceramic Vase 03](https://polyhaven.com/a/ceramic_vase_03) | James Ray Cock |
| 模型与配套材质 | [Pears Asian 01](https://polyhaven.com/a/food_pears_asian_01) | Amal Kumar |
| 模型与贴图 | [Wooden Cutting Board](https://polyhaven.com/a/wooden_cutting_board) | Kuutti Siitonen |
| 模型与配套材质 | [Food Lime 01](https://polyhaven.com/a/food_lime_01) | Oliver Harries |
| 模型与贴图 | [Wooden Bowl 01](https://polyhaven.com/a/wooden_bowl_01) | Oliver Harries |
| 模型与贴图 | [Lemon](https://polyhaven.com/a/lemon) | Kuutti Siitonen |
| 模型与贴图 | [Pot Enamel 01](https://polyhaven.com/a/pot_enamel_01) | Kuutti Siitonen |
| 模型与配套材质 | [Alarm Clock 01](https://polyhaven.com/a/alarm_clock_01) | Yann Kervran、James Ray Cock |
| 模型与贴图 | [Potted Plant 02](https://polyhaven.com/a/potted_plant_02) | Rico Cilliers |
| 模型与配套材质 | [Camera 01](https://polyhaven.com/a/Camera_01) | Rajil Jose Macatangay |

棉针织、针织绒、羊毛人字纹、皮革、粗亚麻和毛圈布等材质提供不同纹理层级。支持 BC 压缩的桌面显卡可以加载 11 组 8K 近景材质。原生包使用 [ISPC Texture Compressor 的 Python 绑定](https://pypi.org/project/ispc-texcomp/) 等工具预压缩。网页版使用 AVIF 传输高清材质，再由 WGSL 转码为 BC7 或 BC4。绘画和小物件按各自的像素精度单独分级。

## 画作

以下公开馆藏图像用于装饰画与画境屏。参见 [The Met 开放获取计划](https://www.metmuseum.org/about-the-met/policies-and-documents/open-access)。

| 馆藏编号 | 作品 | 作者 |
|---|---|---|
| 435882 | [Still Life with Apples and a Pot of Primroses](https://www.metmuseum.org/art/collection/search/435882) | Paul Cézanne |
| 437995 | [Roses in a Bowl](https://www.metmuseum.org/art/collection/search/437995) | Henri Fantin-Latour |
| 437657 | [Landscape at Saint-Ouen](https://www.metmuseum.org/art/collection/search/437657) | Georges Seurat |
| 435883 | [Still Life with Apples and Pears](https://www.metmuseum.org/art/collection/search/435883) | Paul Cézanne |
| 436528 | [Irises](https://www.metmuseum.org/art/collection/search/436528) | Vincent van Gogh |
| 436535 | [Wheat Field with Cypresses](https://www.metmuseum.org/art/collection/search/436535) | Vincent van Gogh |
| 436534 | [Roses](https://www.metmuseum.org/art/collection/search/436534) | Vincent van Gogh |
| 437853 | [Venice, from the Porch of Madonna della Salute](https://www.metmuseum.org/art/collection/search/437853) | Joseph Mallord William Turner |

## 渲染与运行

交互版使用 Three.js r180、WebGPU 和 WGSL。分发的 Three.js 许可见 [THREE-LICENSE.txt](./THREE-LICENSE.txt)。图册由 Blender Cycles 渲染。
