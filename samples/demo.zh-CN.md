---
title: Posemark 演示
author: dd
---

# Posemark 实时预览演示

这个文件覆盖了编辑器的大部分功能。把光标移到某一行，就能看到这一行的 Markdown 标记；其余内容都直接渲染。

[toc]


## 行内格式

**加粗**、*斜体*、***加粗斜体***、~~删除线~~、`行内代码`、==高亮==、H~2~O、X^2^，一个指向[代码仓库](https://github.com/)的链接，以及自动链接 https://example.com。

> 引用块，左侧带一条竖线。
>
> > 还有一层嵌套引用。

## 列表

- 第一项
- 第二项，带一个嵌套列表
  - 嵌套项
  - 另一个嵌套项
- [ ] 未完成的任务
- [x] 已完成的任务

1. 有序列表第一项
2. 第二项
3. 第三项

## 代码

```js {2}
// Shiki 按主题配色渲染；语言后的 `{2}` 会高亮第 2 行
export function greet(name) {
  const parts = ['你好', name];
  return parts.join('，') + '！';
}
```

```python
def fib(n: int) -> int:
    return n if n < 2 else fib(n - 1) + fib(n - 2)
```

```text
不写语言的代码块保持普通的等宽显示。
```

## 公式

行内公式：$e^{i\pi} + 1 = 0$，以及柯西–施瓦茨不等式 $|\langle u, v \rangle| \le \|u\|\,\|v\|$。

$$
\int_{-\infty}^{\infty} e^{-x^{2}}\,\mathrm{d}x = \sqrt{\pi}
$$

## 表格

| 功能 | Typora | Posemark |
| --- | --- | --- |
| 实时预览 | 有 | 有 |
| 大纲面板 | 有 | 有 |
| 公式 | MathJax | KaTeX |
| 图表 | mermaid | mermaid |
| 导出 | HTML/PDF/docx | HTML/PDF |

## 图片

路径相对于当前文档解析：

![Posemark 图片测试](./assets/shot-zh.png)

## 图表

```mermaid
graph TD
  A[Markdown 源码] --> B(Lezer 解析器)
  B --> C{块级还是行内？}
  C -->|块级| D[块级组件]
  C -->|行内| E[行内装饰]
  D --> F[渲染后的文档]
  E --> F
```

---

上面是一条分隔线。演示到这里就结束了。

## 脚注与链接

一句话可以带一个脚注[^why]，指向同级文件的链接会在编辑器中打开，比如[中文 README](../README.zh-CN.md)；外部[网站](https://www.electronjs.org/)则用 <kbd>Ctrl</kbd>+点击打开。

[^why]: 脚注内容会集中到文档末尾的注释区。
  脚注也可以写成多行，续行缩进即可。
