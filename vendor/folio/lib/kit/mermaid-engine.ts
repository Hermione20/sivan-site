// mermaid 引擎静态包装：mermaid.ts 以 import('./mermaid-engine') 按需动态加载本模块，
// 引擎（~1.5MB）被拆为独立 chunk，仅在页面存在图表容器时下载；
// 相比直接 import('mermaid') 裸说明符，静态包装在 dev/build 下的模块解析都是确定的。
import mermaid from "mermaid";

export default mermaid;
