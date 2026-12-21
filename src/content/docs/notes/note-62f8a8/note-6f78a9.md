---
title: "SPI — 寄存器层"
description: "目标**：直接操作 SPI 寄存器，不依赖任何 HAL/LL 封装。 必读手册**：STM32F4/外设.pdf 中 SPI 章节。 SPI 寄存器全览（STM32F4） 地址偏移 | 寄存器 | 描述 | 大小 | 0"
tags: ["spi", "register", "stm32", "layer2"]
pubDate: "2026-07-13"
---

> **目标**：直接操作 SPI 寄存器，不依赖任何 HAL/LL 封装。
> **必读手册**：`STM32F4/外设.pdf` 中 SPI 章节。

---

## SPI 寄存器全览（STM32F4）

| 地址偏移 | 寄存器 | 描述 | 大小 |
|---|---|---|---|
| 0x00 | `SPIx_CR1` | 控制寄存器 1 | 16位 |
| 0x04 | `SPIx_CR2` | 控制寄存器 2 | 16位 |
| 0x08 | `SPIx_SR` | 状态寄存器 | 16位 |
| 0x0C | `SPIx_DR` | 数据寄存器 | 16位 |
| 0x10 | `SPIx_CRCPR` | CRC 多项式寄存器 | 16位 |
| 0x14 | `SPIx_RXCRCR` | RX CRC 寄存器 | 16位 |
| 0x18 | `SPIx_TXCRCR` | TX CRC 寄存器 | 16位 |
| 0x1C | `SPIx_I2SCFGR` | I2S 配置寄存器 | 16位 |
| 0x20 | `SPIx_I2SPR` | I2S 预分频寄存器 | 16位 |

---

## CR1 控制寄存器 1（最核心）

### 位定义

| 位 | 名称 | 类型 | 复位值 | 说明 |
|---|---|---|---|---|
| 15 | BIDIMODE | RW | 0 | 双向数据模式使能（0=双线，1=单线） |
| 14 | BIDIOE | RW | 0 | 双向模式下的输出使能 |
| 13 | CRCEN | RW | 0 | 硬件 CRC 使能 |
| 12 | CRCNEXT | RW | 0 | 下一个发送 CRC |
| 11 | DFF | RW | 0 | 数据帧格式（0=8位，1=16位） |
| 10 | RXONLY | RW | 0 | 只接收模式 |
| 9 | SSM | RW | 0 | 软件从设备管理 |
| 8 | SSI | RW | 0 | 内部从设备选择 |
| 7 | LSBFIRST | RW | 0 | 帧格式（0=MSB先行，1=LSB先行） |
| 6 | SPE | RW | 0 | SPI 使能 |
| 5:3 | BR[2:0] | RW | 000 | 波特率控制 |
| 2 | MSTR | RW | 0 | 主设备选择 |
| 1 | CPOL | RW | 0 | 时钟极性 |
| 0 | CPHA | RW | 0 | 时钟相位 |

### BR 波特率分频（与 PCLK 的关系）

| BR[2:0] | 分频系数 |
|---|---|
| 000 | fPCLK / 2 |
| 001 | fPCLK / 4 |
| 010 | fPCLK / 8 |
| 011 | fPCLK / 16 |
| 100 | fPCLK / 32 |
| 101 | fPCLK / 64 |
| 110 | fPCLK / 128 |
| 111 | fPCLK / 256 |

> **注意**：SPI1 挂在 APB2 上（最高 84MHz），SPI2/3 挂在 APB1 上（最高 42MHz）。

---

## SR 状态寄存器

| 位 | 名称 | 说明 |
|---|---|---|
| 7 | BSY | 忙标志（1=正在通信或 Tx/Rx FIFO 非空） |
| 6 | OVR | 溢出标志 |
| 5 | MODF | 模式错误 |
| 4 | CRCERR | CRC 错误 |
| 3 | UDR | 欠载错误（I2S） |
| 2 | CHSIDE | 声道（I2S） |
| 1 | TXE | **发送缓冲区空**（1=可以写入 DR） |
| 0 | RXNE | **接收缓冲区非空**（1=可以读取 DR） |

### 关键状态判断宏

```c
// 等待发送缓冲区空（可以发下一个字节）
#define SPI_WAIT_TXE(spi)    while(!((spi)->SR & SPI_SR_TXE))

// 等待接收缓冲区非空（收到一个字节）
#define SPI_WAIT_RXNE(spi)   while(!((spi)->SR & SPI_SR_RXNE))

// 等待忙状态结束
#define SPI_WAIT_BSY(spi)    while(((spi)->SR & SPI_SR_BSY))

// 检查溢出错误
#define SPI_CHECK_OVR(spi)    if((spi)->SR & SPI_SR_OVR) { \
                                  (void)(spi)->DR; (void)(spi)->SR; \
                              }
```

---

## 完整寄存器编程实现

### SPI1 初始化（直接操作寄存器）

```c
// 基于 STM32F407, SPI1 on PA5(SCK) PA6(MISO) PA7(MOSI)
// Mode 0 (CPOL=0, CPHA=0), 主模式, 8位, MSB先行, 软件CS

void SPI1_Init_Reg(void)
{
    // 1. 使能时钟
    RCC->AHB1ENR  |=  RCC_AHB1ENR_GPIOAEN;   // GPIOA 时钟
    RCC->APB2ENR  |=  RCC_APB2ENR_SPI1EN;    // SPI1 时钟 (APB2)

    // 2. 配置 GPIO 为复用功能
    // PA5(SCK)  AF5, 推挽, 高速, 无上拉
    // PA6(MISO) AF5, 推挽, 高速, 无上拉 (作为输入时实际由外部驱动)
    // PA7(MOSI) AF5, 推挽, 高速, 无上拉
    GPIOA->MODER  &= ~(GPIO_MODER_MODER5 | GPIO_MODER_MODER6 | GPIO_MODER_MODER7);
    GPIOA->MODER  |=  (GPIO_MODER_MODER5_1 | GPIO_MODER_MODER6_1 | GPIO_MODER_MODER7_1);
                       // 10 = 复用功能
    
    GPIOA->OSPEEDR |=  (GPIO_OSPEEDER_OSPEEDR5 | GPIO_OSPEEDER_OSPEEDR6 | GPIO_OSPEEDER_OSPEEDR7);
                       // 高速
    
    GPIOA->PUPDR   &= ~(GPIO_PUPDR_PUPDR5 | GPIO_PUPDR_PUPDR6 | GPIO_PUPDR_PUPDR7);
                       // 00 = 无上拉无下拉
    
    GPIOA->AFR[0]  &= ~(0xFFF << 20);  // 清 AFR[5:7] 位
    GPIOA->AFR[0]  |=  (5 << 20) | (5 << 24) | (5 << 28);
                       // AF5 = SPI1 复用功能

    // 3. 配置 CS 引脚 (PA4) 为通用推挽输出
    GPIOA->MODER  |=  GPIO_MODER_MODER4_0;   // 01 = 通用输出
    GPIOA->OSPEEDR|=  GPIO_OSPEEDER_OSPEEDR4; // 高速
    GPIOA->PUPDR  &= ~GPIO_PUPDR_PUPDR4;     // 无上拉
    CS_HIGH();  // 片选默认高电平

    // 4. 配置 SPI1 CR1
    // CPOL=0(0<<1), CPHA=0(0<<0) → Mode 0
    // MSTR=1(1<<2), BR=011(3<<3) → fPCLK/16
    // SSM=1(1<<9), SSI=1(1<<8) → 软件CS管理
    // SPE=0(0<<6) → 先不使能，最后再使能
    // LSBFIRST=0, DFF=0, RXONLY=0, BIDIMODE=0
    SPI1->CR1 = (0 << 1)   // CPOL = 0
              | (0 << 0)   // CPHA = 0
              | (1 << 2)   // MSTR = 1
              | (3 << 3)   // BR   = 011 (div 16)
              | (0 << 7)   // LSBFIRST = 0
              | (1 << 9)   // SSM  = 1
              | (1 << 8);  // SSI  = 1

    // 5. 使能 SPI
    SPI1->CR1 |= (1 << 6);  // SPE = 1
}

// 等价于：
// SPI1->CR1 = 0x0347;
```

### SPI 读写字节

```c
// SPI 读写一个字节（全双工）
uint8_t SPI1_ReadWriteByte_Reg(uint8_t txData)
{
    // 等待 TXE（发送缓冲区空）
    while (!(SPI1->SR & (1 << 1)));  // SR.TXE = bit1
    
    // 写入数据到 DR（自动启动发送）
    *((__IO uint8_t *)&SPI1->DR) = txData;
    
    // 等待 RXNE（接收缓冲区非空）
    while (!(SPI1->SR & (1 << 0)));  // SR.RXNE = bit0
    
    // 读取 DR 中接收到的数据
    return *((__IO uint8_t *)&SPI1->DR);
}

// 使用 8位访问方式（__IO uint8_t *）确保只操作低8位
// 如果直接写 SPI1->DR = txData, 编译器可能使用16位写入
// 16位写入在 STM32F4 上需要 16位对齐的地址, 某些情况会出问题
```

### 片选控制

```c
#define CS_LOW()    GPIOA->BSRR = (uint32_t)GPIO_PIN_4 << 16  // BR4=1: 复位
#define CS_HIGH()   GPIOA->BSRR = GPIO_PIN_4                   // BS4=1: 置位

// 使用 BSRR 寄存器（写1有效）
// - 低16位: 对应引脚置位
// - 高16位: 对应引脚复位
// 原子操作，无需关中断
```

### 完整读写示例

```c
// W25Q32 Flash 读写示例
#define W25X_WriteEnable      0x06
#define W25X_WriteDisable     0x04
#define W25X_ReadStatusReg    0x05
#define W25X_ReadData         0x03
#define W25X_PageProgram      0x02
#define W25X_SectorErase      0x20

// 读状态寄存器
uint8_t W25Q_ReadStatus(void)
{
    uint8_t status;
    CS_LOW();
    SPI1_ReadWriteByte_Reg(W25X_ReadStatusReg);
    status = SPI1_ReadWriteByte_Reg(0xFF);
    CS_HIGH();
    return status;
}

// 等待空闲
void W25Q_WaitBusy(void)
{
    while (W25Q_ReadStatus() & 0x01);  // BUSY 位等待
}

// 扇区擦除（4KB）
void W25Q_SectorErase(uint32_t addr)
{
    CS_LOW();
    SPI1_ReadWriteByte_Reg(W25X_WriteEnable);
    CS_HIGH();
    
    CS_LOW();
    SPI1_ReadWriteByte_Reg(W25X_SectorErase);
    SPI1_ReadWriteByte_Reg((addr >> 16) & 0xFF);  // 地址高字节
    SPI1_ReadWriteByte_Reg((addr >> 8) & 0xFF);   // 地址中字节
    SPI1_ReadWriteByte_Reg(addr & 0xFF);           // 地址低字节
    CS_HIGH();
    
    W25Q_WaitBusy();
}

// 页写入（256字节）
void W25Q_PageProgram(uint32_t addr, uint8_t *data, uint16_t len)
{
    CS_LOW();
    SPI1_ReadWriteByte_Reg(W25X_WriteEnable);
    CS_HIGH();
    
    CS_LOW();
    SPI1_ReadWriteByte_Reg(W25X_PageProgram);
    SPI1_ReadWriteByte_Reg((addr >> 16) & 0xFF);
    SPI1_ReadWriteByte_Reg((addr >> 8) & 0xFF);
    SPI1_ReadWriteByte_Reg(addr & 0xFF);
    
    for (uint16_t i = 0; i < len; i++) {
        SPI1_ReadWriteByte_Reg(data[i]);
    }
    CS_HIGH();
    
    W25Q_WaitBusy();
}

// 读数据
void W25Q_ReadData(uint32_t addr, uint8_t *buf, uint16_t len)
{
    CS_LOW();
    SPI1_ReadWriteByte_Reg(W25X_ReadData);
    SPI1_ReadWriteByte_Reg((addr >> 16) & 0xFF);
    SPI1_ReadWriteByte_Reg((addr >> 8) & 0xFF);
    SPI1_ReadWriteByte_Reg(addr & 0xFF);
    
    for (uint16_t i = 0; i < len; i++) {
        buf[i] = SPI1_ReadWriteByte_Reg(0xFF);  // 发送空字节提供时钟
    }
    CS_HIGH();
}
```

---

## 常见调试问题

| 现象 | 可能原因 | 检查点 |
|---|---|---|
| SCK 无波形 | SPI 未使能 / 时钟未开 | RCC->APBxENR, CR1.SPE |
| MISO 始终为高/低 | 从设备未工作 / CS 控制错误 | 检查 CS 时序（逻辑分析仪） |
| 数据全为 0xFF | 总线浮空 / 焊接问题 | 示波器测 MISO |
| 数据错位（移位1位） | CPOL/CPHA 不匹配 | 核对从设备要求的模式 |
| 数据高低字节反了 | LSBFIRST 设置错误 | W25Q 需要 MSB 先行 |
| 写入不成功 | 擦除后未写 / 未使能 | 写前必须发 WRITE ENABLE |
| 偶发通信失败 | 总线速度过高 | 降低 BR 分频系数 |

---

## 对比：HAL vs 寄存器

| 对比项 | HAL 库 | 直接寄存器操作 |
|---|---|---|
| 代码量 | 少（调用函数） | 多（手动配置每一位） |
| 可读性 | 高（宏定义清晰） | 中（需要手册对照） |
| 执行效率 | 稍低（函数调用开销） | 最高 |
| 调试难度 | 低 | 高（需理解每位含义） |
| 可移植性 | 高（换芯片改宏） | 低（依赖特定寄存器） |
| 理解深度 | API 使用者 | 硬件控制者 |

---

## 参考

- [SPI_第一性原理](/notes/note-62f8a8/note-6ba474/) — SPI 物理本质
- [SPI_HAL层](/notes/note-62f8a8/note-207298/) — HAL 库 SPI 分析
- `STM32F4/外设.pdf` — 芯片参考手册 SPI 章节
- `第一性SPI.canvas` — SPI 第一性原理画布
- `测试任务/第二层测试_SPI寄存器编程` — 寄存器编程测试
