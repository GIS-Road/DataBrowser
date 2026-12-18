# DataBrowser

一个基于 Electron 的数据库浏览器

使用 Vue3 + ElementPlus 实现数据库浏览器的功能


# 系统结构

```text
DataBrowser/
├─ .gitignore                    # Git 忽略规则（node_modules、dist、release 等）
├─ LICENSE                       # MIT 开源协议
├─ README.md                     # 项目一行说明
├─ package.json                  # 依赖清单 + 6 条 npm 命令 + 打包白名单
├─ package-lock.json             # 依赖版本锁定（npm install 的精确快照）
├─ vite.config.mjs               # Vite 编译配置：root/base/outDir/vue 插件
├─ scripts/                      # 开发期工具箱，不进安装包
│  ├─ run-electron.cjs           #   Electron 启动器：剥离 ELECTRON_RUN_AS_NODE
│  ├─ dev.cjs                    #   开发模式：起 Vite server + Electron（热更新）
│  ├─ check.cjs                  #   自检：19 项纯 Node 检查，不开 GUI、不连库
│  └─ smoke-app/                 #   冒烟测试专用第二入口
│     ├─ package.json            #     测试 app 清单（独立名字隔离配置）
│     └─ smoke.cjs               #     启动完整应用、探 DOM、截图
└─ src/
   ├─ assets/                    # 静态资源
   │  └─ app-preview.png         #   冒烟测试生成的应用截图
   ├─ main/                      # 主进程（Node）：所有 IO 和原生能力
   │  ├─ index.cjs               #   入口：窗口 + 24 个 IPC handler + 演示/真实分流
   │  ├─ preload.cjs             #   安全桥：contextBridge 白名单，唯一对外通道
   │  ├─ db.cjs                  #   PG 数据服务：连接池、查询、导出
   │  ├─ sql.cjs                 #   SQL 安全构造：标识符白名单 + WHERE 子集
   │  ├─ connections.cjs         #   连接持久化：safeStorage(DPAPI) 加密密码
   │  ├─ ingest.cjs              #   入库向导：解析→预检→单事务→留痕→重跑
   │  ├─ demo.cjs                #   演示数据：无 PG 时全流程可点
   │  └─ errors.cjs              #   错误翻译：pg 错误码 → 11 类可操作提示
   └─ renderer/                  # 渲染进程（Vue3）：只负责画
      ├─ index.html              #   HTML 入口：空 div#app + CSP
      └─ src/
         ├─ main.js              #   Vue 启动：createApp(App).mount('#app')
         ├─ App.vue              #   布局骨架：标题栏/菜单/工具栏/三栏/状态栏
         ├─ api.js               #   桥包装：window.pgIngest 的 24 个方法
         ├─ store.js             #   状态中枢：reactive state + A 动作对象
         ├─ styles.css           #   全应用样式（科技蓝六色）
         └─ components/          #   10 个业务组件
            ├─ TitleBar.vue      #     无边框标题栏 + 窗口控制
            ├─ ObjectTree.vue    #     左侧对象树：schema/表/视图
            ├─ DataView.vue      #     数据网格：分页/WHERE/列显隐
            ├─ Inspector.vue     #     右侧行检查器：完整 WKT + 有效性
            ├─ SchemaView.vue    #     表结构只读：字段/索引
            ├─ IngestWizard.vue  #     入库向导四步
            ├─ TaskLog.vue       #     任务日志 + 失败行重跑
            ├─ ConnectionDialog.vue  #  新建/编辑连接
            └─ OpenTableDialog.vue   #  打开表搜索
```

# 系统界面

![DataBrowser 界面](src/assets/app-preview.png)