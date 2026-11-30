# 接入私有 COS 素材库

首次连接时，网关从 COS 读取图片目录，并在后台生成 480 像素 WebP 缩略图。目录和缩略图保存在网关硬盘，多个访问者共用，同一网关重启后继续使用。浏览和搜图从网关读取缩略图，下载原图时签发 90 秒有效的 COS 下载地址。

## 运行

在本目录使用 Node.js 22 或更高版本运行 `npm install`，然后用 `npm start` 启动。部署环境应提供 HTTPS，服务默认只监听本机 `127.0.0.1:8793`。使用容器或云平台端口代理时，将 `XUNTU_BIND` 设为 `0.0.0.0`，端口从平台提供的 `PORT` 读取。

| 服务端环境变量 | 设置 |
| --- | --- |
| `COS_SECRET_ID`、`COS_SECRET_KEY` | 配置到服务端密钥环境。授权仅需桶的 `cos:GetBucket` 和图库对象的 `cos:GetObject` |
| `COS_SESSION_TOKEN` | 使用临时凭据时一起配置 |
| `XUNTU_ACCESS_CODE` | 团队访问码，使用 `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"` 生成 |
| `XUNTU_COS_BUCKET`、`XUNTU_COS_REGION` | 默认是 `lorealmu-1540091546` 和 `ap-guangzhou`。修改时同步更新网站的 `cos-config.json` |
| `XUNTU_COS_PREFIX` | 可选。为空时读取全桶。测试时可限制到单个目录，例如 `产品/主品/` |
| `XUNTU_COS_THUMBNAIL_PREFIX` | 可选。设置后优先读取桶内已有的 WebP 缩略图。其完整对象键为该前缀、原图对象键和 `.webp` 后缀，例如 `thumbs/products/a.png.webp` |
| `XUNTU_COS_CACHE_DIR` | 硬盘缓存目录。默认是用户目录下的 `.cache/xuntu-cos-gateway`。上线时指向一个可写的持久磁盘，位置应在网站静态目录之外 |
| `XUNTU_COS_LOCAL_SYNC` | 本机版可设为 `1`，从本机网页上的「刷新素材库」重新读取 COS 目录。在线网关使用默认设置 |
| `XUNTU_COS_SYNC_CODE` | 可选的管理员同步密钥，格式与团队访问码相同，使用不同值。管理员可用该密钥作为 Bearer token 向网关发送 `POST /sync`，更新目录并生成缺失缩略图 |
| `XUNTU_ORIGINS` | 允许访问的网页来源，用逗号隔开。默认允许当前 GitHub Pages 域名和 `http://127.0.0.1:8792` |

本地网页从主项目运行 `node serve.cjs`。本机连接网关后可手动同步 COS、取原图和导入 Photoshop。

## 网站缩略图

在项目根目录运行 `node scripts/site-previews.cjs export "<含 catalog.json 的网关缓存目录>"`，生成 `cos-snapshot/manifest.json` 和按内容命名的 WebP。导出只读本机缓存，每条记录都须有完整预览。图库更新时重新导出并随网站发布。Pages 构建会复核每张图的内容哈希，只打包当前清单引用的预览。

访客打开页面、翻页、筛选和以图搜图均从网站读取目录和缩略图。原图留在私有 COS 桶中。公开网站的两个原图按钮按需连接访客电脑的 `127.0.0.1:8793` 助手，首次使用时输入该助手的访问码。助手校验来源、访问码和素材 ID，用发布清单查找单张原图。单独安装时将 `XUNTU_SITE_MANIFEST` 指向同一份发布清单。导入 PS 前请打开目标文档；浏览器提示访问本地网络时选择允许。在已登录的本机网站点击图库连接按钮可以复制本机访问码。

如果另行部署团队授权网关，可在 `cos-config.json` 的 `apiEndpoint` 中设置其 HTTPS 地址以提供下载。PS 导入仍通过访客电脑的助手执行。

## 请求记录

连接后点击「COS 素材库」→「查看请求记录」。数字从当前服务进程启动时开始计算，分别记录目录读取尝试、缩略图来源读取尝试和原图链接签发。原图链接的签发次数可能与实际下载次数不同。缩略图按源文件版本缓存，已生成的版本在同步时复用。无法生成的预览会记录下来，供下次手动同步重试。超过 32 MB 或 3500 万像素的源图需要预先提供缩略图，仍可通过详情下载原图。
