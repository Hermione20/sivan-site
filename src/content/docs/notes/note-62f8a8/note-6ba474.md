---
title: "SPI 第一性原理"
description: "思考**：\"如果世界上没有 SPI 外设硬件，如何用最少的资源让两个芯片交换数据？\" 关联画布：第一性SPI.canvas 核心本质：循环移位寄存器对 两个设备之间交换 **N 位数据**，最精简的硬件就是： 物理要件 "
tags: ["spi", "first-principles", "communication"]
pubDate: "2026-07-13"
---

> **思考**："如果世界上没有 SPI 外设硬件，如何用最少的资源让两个芯片交换数据？"
> 关联画布：`第一性SPI.canvas`

---

## 核心本质：循环移位寄存器对

两个设备之间交换 **N 位数据**，最精简的硬件就是：

```
                         ┌─────────────────────┐
                         │    Master (主机)      │
                         │  ┌──────────┐        │
MOSI ────────────────────┼──┤ DO  shift│        │
                         │  │    register       │
MISO ────────────────────┼──┤ DI       │        │
                         │  └──────────┘        │
                         │       ↑  CLK         │
                         └───────┼──────────────┘
                                 │ SCK
                         ┌───────┼──────────────┐
                         │       │  CLK         │
                         │  ┌──────────┐        │
                         │  │ DI  shift│        │
                         │  │    register       │
                         │  └──────────┘        │
                         │    Slave (从机)       │
                         └─────────────────────┘
```

### 物理要件

| 要件 | 说明 | 工程实现 |
|---|---|---|
| **2个 N 位移位寄存器** | 主从设备各一个，首尾相连成环 | 芯片内部的移位寄存器硬件 |
| **1个时钟源** | 驱动所有移位寄存器同步移位 | SCK 引脚（由 Master 驱动） |
| **1根片选线** | 告诉从设备"这次通信你是参与者" | CS/SS 引脚 |

### 本质特性

```
每个 SCK 时钟脉冲 → 两个移位寄存器同时移一位
                  → Master 的 DO bit 送到 Slave 的 DI
                  → Slave 的 DO bit 送到 Master 的 DI
                  → N 个脉冲后，双方交换了 N 位数据
```

**所以 SPI 是全双工的** —— 每次读操作必然伴随一次写操作。这就是为什么 SPI 读数据时必须发送"空字节"（0x00 或 0xFF）来提供时钟。

---

## CPOL 和 CPHA 的物理含义

### CPOL (Clock POLarity) — 时钟空闲电平

| CPOL | 空闲时 SCK 电平 |
|---|---|
| 0 | 低电平 |
| 1 | 高电平 |

### CPHA (Clock PHAse) — 数据采样边沿

| CPHA | 数据采样时刻 | 数据变化时刻 |
|---|---|---|
| 0 | 第一个边沿采样 | 第二个边沿变化 |
| 1 | 第二个边沿采样 | 第一个边沿变化 |

### 四种模式

```
Mode 0 (CPOL=0, CPHA=0): 空闲低, 上升沿采样, 下降沿变化
Mode 1 (CPOL=0, CPHA=1): 空闲低, 下降沿采样, 上升沿变化
Mode 2 (CPOL=1, CPHA=0): 空闲高, 下降沿采样, 上升沿变化
Mode 3 (CPOL=1, CPHA=1): 空闲高, 上升沿采样, 下降沿变化
```

**重要**：主从设备的模式必须一致。以 W25QXX Flash 为例，通常支持 Mode 0 和 Mode 3。

---

## 从第一性原理到工程实现

### 层次递进

```mermaid
flowchart LR
    A[物理原理:<br>两个移位寄存器] --> B[GPIO模拟:<br>Bit-Banging SPI]
    B --> C[HAL库:<br>HAL_SPI_TransmitReceive]
    C --> D[寄存器层:<br>操作 SPI->CR1/DR/SR]
```

### Step 1: 用 GPIO 模拟 SPI（理解本质）

```c
// 手动模拟 SPI Mode 0 (CPOL=0, CPHA=0)
// 这是理解 SPI 本质的最好方式

void SPI_BitBanging_Init(void) {
    // 设置 SCK, MOSI, CS 为输出
    // 设置 MISO 为输入
    SCK_LOW();  // CPOL=0: 空闲低电平
    CS_HIGH();  // 片选默认高
}

void SPI_BitBanging_CS_LOW(void)  { CS_LOW();  delay_us(1); }
void SPI_BitBanging_CS_HIGH(void) { CS_HIGH(); delay_us(1); }

uint8_t SPI_BitBanging_ReadWrite(uint8_t txData) {
    uint8_t rxData = 0;
    
    for (int i = 7; i >= 0; i--) {
        // SCK 低电平: 设置 MOSI（数据在第一个边沿前准备好）
        if (txData & (1 << i))
            MOSI_HIGH();
        else
            MOSI_LOW();
        
        delay_us(1);
        SCK_HIGH();  // 上升沿: 从设备采样 MOSI，主设备采样 MISO
        
        // 读取 MISO
        if (MISO_READ())
            rxData |= (1 << i);
        
        delay_us(1);
        SCK_LOW();   // 下降沿: 数据变化
    }
    
    return rxData;
}
```

> 自己手写一遍 Bit-Banging 后，再去看 SPI 外设框图，会发现**外设硬件就是在帮你自动完成上面的循环**——只是更快、更稳定。

### Step 2: 意识到 CS 的本质

CS 不仅仅是一个"片选"，它是告诉从设备："后面跟着的时钟属于你"。所以：

- CS 拉低 → 从设备开始监听 SCK
- SCK 脉冲 → 数据交换
- CS 拉高 → 从设备认为通信结束

---

## SPI vs 其他协议的第一性对比

| 协议 | 本质 | 时钟 | 方向 | 最少引脚 |
|---|---|---|---|---|
| **SPI** | 循环移位寄存器对 | 独立时钟线 SCK | 全双工 | 4 (MOSI/MISO/SCK/CS) |
| **I2C** | 开漏总线 + 地址仲裁 | 同步时钟 SCL | 半双工 | 2 (SDA/SCL) |
| **UART** | 异步帧传输 | 无独立时钟（约定波特率） | 全双工 | 2 (TX/RX) |
| **CAN** | 差分总线 + 非破坏性仲裁 | 同步位时序 | 半双工 | 2 (CAN_H/CAN_L) |

---

## 参考

- `第一性SPI.canvas` — SPI 第一性原理画布
- [SPI_HAL层](/notes/note-62f8a8/note-207298/) — HAL 库 SPI 源码分析
- [SPI_寄存器层](/notes/note-62f8a8/note-6f78a9/) — SPI 寄存器编程
- `第一性嵌入式.canvas` — 嵌入式学习的第一性原理框架
