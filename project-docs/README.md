# Apifox 本地监听

使用 macOS、Node.js 22.18+ 和 Apifox CLI 2.2.12。项目直接运行 TypeScript，SQLite 使用 Node 内置模块。仅查询 Apifox 官方云端项目的主分支，包含订阅目录下的子目录。不会请求业务接口或调用大模型。可选用企微、飞书和钉钉群机器人接收变更详情。

## 首次使用

在项目目录下操作。保留已有的 `config.json`。仅在文件缺失时按以下结构新建，并执行 `chmod 600 config.json`。

```json
{
  "projectId": "",
  "accessToken": "",
  "folderIds": [],
  "intervalMinutes": 3,
  "wecomWebhookUrl": "",
  "feishuWebhookUrl": "",
  "feishuSecret": "",
  "dingtalkWebhookUrl": "",
  "dingtalkSecret": ""
}
```

1. 编辑 `config.json`，填写 `projectId` 和 `accessToken`。令牌只需要原始值。`folderIds` 可暂留空数组。
2. 执行 `./start.command --folders`，按路径找到需要的目录。将对应的数字 ID 填入 `folderIds`，例如 `[12345, 67890]`。任一目录不存在时整轮停止写入。
3. `intervalMinutes` 为轮询间隔，单位是整数分钟，建议从 3 开始。配置修改后重启程序生效。
4. 执行 `./start.command --once`，第一次完整读取后建立基线。用 `./start.command` 启动持续监听，按 Ctrl+C 退出。启动时立即检查，每轮串行，超出周期会跳过错过的轮次。
5. 执行 `./start.command --history` 在本机查看当前订阅最近 20 次有变化的检查记录，无需网络。历史记录没有自动清理。项目或目录 ID 集合改变时使用独立基线，切回原配置可继续原记录。

## Webhook 变更通知

将群机器人的完整 HTTPS 地址填入对应字段，留空即关闭。每个平台支持一个地址，可以同时启用。开启后，单次检查和持续监听都会把订阅目录、接口名、ID、字段路径及修改前后值发送至对应群，请先确认群成员的访问范围。使用关键词校验时可设为 `Apifox`。

| 渠道 | 地址字段 | 签名 |
| --- | --- | --- |
| 企微群机器人 | `wecomWebhookUrl`，保留地址中的 key | 无额外设置 |
| 飞书自定义机器人 | `feishuWebhookUrl` | 开启签名校验时填写 `feishuSecret` |
| 钉钉自定义机器人 | `dingtalkWebhookUrl`，保留 access_token | 开启加签时填写 `dingtalkSecret` |

首次建立基线和查看历史不会发消息。启用新地址不会重发旧历史，已有基线的下一次检查会通知从该基线开始的新差异。同轮变化合并，长消息分段，每个目标每轮最多发送 10 条。

失败或超时会保留发送进度，在同一订阅和同一地址下，下一轮成功检查后继续发送，即使本轮没有新变化。更换地址后不会转发原地址的待发内容。平台已收到但网络未返回确认时，重试可能重复。请避免同时运行多个监听进程。若已有 Apifox 直连群通知，可在确认新推送正常后停用旧规则以免重复。

## 清空本地数据

先按 Ctrl+C 停止监听，再在项目目录执行 `npm run db:clear`。命令会直接清空本机所有项目和订阅的快照、变更历史和待发消息，无法撤销。保留数据库表结构、配置文件和钥匙串密钥，不影响 Apifox 云端数据。下次成功检查会重新建立基线。

## 数据范围

- 接口按 ID 区分。CLI 读取项目的目录和接口列表，在本地筛选后获取目标接口详情。进入、离开订阅范围不直接等同于新建或删除。
- 记录名称、路径、状态、说明、请求参数、Body 和响应结构，显示嵌套字段类型、说明、必填、枚举等变化。跟踪 `#/definitions/数字ID` 引用及 CLI 返回的公共响应组件。未展开的其他引用只比较引用值。
- 不保存请求和响应示例、原始报文、鉴权设置或脚本。过滤请求头、Cookie 和敏感字段的默认值等信息。接口说明和字段名称仍属于内部数据，终端输出请勿外发。
- 轮询比较两次成功读取的结果，离线或两次检查之间的中间版本无法还原。时间为本机检测时间。
- `config.json` 含明文凭据，已在 Git 忽略列表中。请保留 `chmod 600 config.json` 权限，注意桌面同步与备份设置。无需填写企微地址。
- SQLite 文件位于 `~/Library/Application Support/apifox-monitor/monitor.db`。最新快照与差异记录内容使用 AES-256-GCM 加密，检测时间和订阅摘要未加密。密钥由 macOS 登录钥匙串 `apifox-monitor.local` 保管。丢失该密钥后原数据无法解密。钥匙串不可用时不降级为明文存储。

## 开发检查

`npm ci` 安装开发依赖。`npm run typecheck` 检查类型，`npm test` 使用模拟接口和临时数据库，不读取真实的项目配置。
