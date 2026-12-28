---
layout: post
title: "Go 并发架构全景：goroutine、channel、sync 与 context"
date: 2026-12-28
category: Go
tags:
  - Go
  - 并发
  - 架构
summary: "从整体分层地图出发，梳理 Go 并发的执行层、通信层、同步层与控制层，结合示意图与常见并发模式建立完整的工程心智模型。"
toc: true
---

Go 的并发能力可以拆成四块来理解：**用 goroutine 承载并发任务**、**用 channel 在任务之间传递数据和信号**、**用 `sync` 保护共享内存**、**用 `context` 统一管理取消和超时**。

这篇文章先给出整体分层地图，再由下到上拆解每一层的核心机制，最后落到日常开发中最常用的五种并发模式、相关标准库包以及排查工具。

## 0. 整体地图

在写并发代码时，业务层直接接触的语法和库只有寥寥几个，但背后有一整套运行时调度器、网络轮询器和系统调用在协同工作。

{% include diagrams/go-arch.html %}

<div class="callout">
<div class="callout-label">设计定位</div>
<p>与许多把并发完全放在标准库里的语言不同，Go 把并发执行单位（<code>goroutine</code>）和通信管道（<code>channel</code>、<code>select</code>）直接做进了语言语法层，运行时则负责把海量任务复用到有限的操作系统线程上。</p>
</div>

## 1. 执行层：goroutine 与 G-M-P 调度器

goroutine 是 Go 运行时调度的轻量并发执行单元。程序里可以同时启动成千上万个 goroutine，运行时通过 **G-M-P** 调度模型把它们复用到少量操作系统线程上：

| 角色 | 含义 | 说明 |
| --- | --- | --- |
| **G** | goroutine 本身 | 携带独立的可增长栈（初始仅 KB 级）和执行上下文 |
| **M** | 操作系统线程 | 真正向内核申请、在 CPU 上执行指令的载体 |
| **P** | 逻辑处理器 | 持有本地运行队列；goroutine 必须绑定到 P 才能运行，默认数量等于 CPU 核数（`GOMAXPROCS`） |

{% include diagrams/go-gmp.html %}

### goroutine 与操作系统线程的差别

| 对比项 | 操作系统线程 | goroutine |
| --- | --- | --- |
| 创建开销 | 较大，需要陷入内核分配资源 | 很小，由用户态运行时直接创建 |
| 栈空间 | 通常 MB 级固定栈 | 初始仅 KB 级，按需自动扩缩 |
| 调度方式 | 操作系统内核抢占调度 | Go 运行时在用户态调度到少量线程上 |
| 并发规模 | 通常几百到几千 | 可达数十万乃至百万级 |
| 结果返回 | 借助共享内存或封装对象 | 无返回值，通常通过 channel 或 `sync` 工具传回 |

日常使用 goroutine 有三个基本约束：

- **默认不需要提前建线程池**：需要并发直接 `go f()` 即可；只有在需要控制下游压力或限制资源占用时，才显式限制并发度。
- **无法从外部强制终止**：goroutine 没有暴露 ID，也不能被外部强杀，每个后台 goroutine 都必须有清晰的退出路径（最常见的是监听 `ctx.Done()`）。
- **共享变量默认不是并发安全的**：多个 goroutine 同时读写同一块内存且存在写操作时，必须通过 channel、锁或原子操作来保护。

## 2. 通信层：channel 与 select

channel 是带类型的并发安全管道，同时承担**数据传递**和**同步协调**两个职责。Go 社区常说“不要通过共享内存来通信，而要通过通信来共享内存”，核心指的就是优先用 channel 交接数据所有权和状态信号。

{% include diagrams/go-channel.html %}

### channel 的行为规则

| 操作 | 结果 |
| --- | --- |
| 向已关闭的 channel 发送 | 触发 panic |
| 关闭已关闭的 channel，或关闭 nil channel | 触发 panic |
| 向 nil channel 发送或从它接收 | 永久阻塞 |
| 从已关闭的 channel 接收 | 先取完缓冲区里剩余的值，随后立即返回元素零值，且第二个返回值 `ok` 为 `false` |
| `for v := range ch` | 持续读取，直到 channel 被关闭后自然退出循环 |

遵循一条铁律可以避开大多数事故：**始终由发送方关闭 channel，且只关闭一次；接收方永远不要关闭 channel**。

### select：多路等待

`select` 语法上像 `switch`，但每个分支对应一次 channel 收发操作。它会同时监听多个分支，**哪个先就绪就执行哪个**；如果同时有多个就绪，会随机选一个执行；如果都没就绪，就阻塞等待。

```go
// 带超时地等待结果返回
select {
case res := <-resultCh:
    use(res)
case <-time.After(2 * time.Second):
    return errors.New("timeout")
}
```

两条实用经验：

- 加上 `default` 分支后，`select` 变为非阻塞：若所有 channel 分支都未就绪，立即执行 `default`。
- 超时、取消、退出通知在 Go 里几乎都会汇聚成 `select` 里的一个 `case <-done` 分支。

## 3. 同步层：锁与原子操作

channel 擅长任务协作，而当场景仅仅是保护一块共享状态（例如内存缓存、计数器）时，直接用 `sync` 包往往更直白、开销也更低。Go 标准库刻意保持了极简的同步原语集合：

| 类型 | 用途 |
| --- | --- |
| `sync.Mutex` | 互斥锁，同一时刻仅允许一个 goroutine 持有 |
| `sync.RWMutex` | 读写锁，读锁共享、写锁独占，适合读多写少场景 |
| `sync.WaitGroup` | 等待一组 goroutine 全部执行完成 |
| `sync.Once` | 保证某段初始化逻辑在并发环境下只执行一次 |
| `sync.Cond` | 条件变量，用于等待某个业务条件成立 |
| `sync/atomic` | 原子操作，适合轻量计数、状态标志位与原子指针替换 |

### `sync.Mutex` 加锁时的三个阶段

Go 的互斥锁在底层同样借助操作系统的阻塞原语（例如 Linux 上的 `futex`），但在用户态多做了一层面向 goroutine 的调度封装：

1. **无竞争（快路径）**：仅通过一次原子操作将锁状态置为已占用，全程不陷入内核。
2. **轻度竞争**：先短暂自旋几次，期待持锁方很快释放；如果仍拿不到，就把当前 goroutine 挂入等待队列休眠，让底层线程切去执行其他 goroutine。
3. **长时间等待（饥饿模式）**：当有等待者排队超过 1 毫秒时，锁自动切入饥饿模式。解锁时不再允许新来的 goroutine 抢占，而是直接把锁移交给队首等待者，保证先来先得。

<div class="callout">
<div class="callout-label">刻意省略的特性</div>
<p><code>sync.Mutex</code> 不支持可重入（同一 goroutine 重复加锁会直接死锁），也没有带超时的 <code>TryLock</code> 或可中断加锁。需要超时或取消控制时，通常会改用带缓冲 channel 模拟锁并配合 <code>select</code> 监听 <code>ctx.Done()</code>，或者调整函数边界让锁的持有范围更清晰。</p>
</div>

### 锁与 channel 如何取舍

- **保护内部共享状态**（结构体字段、缓存 map）：优先用 `sync.Mutex` 或 `sync.RWMutex`。
- **简单计数或开关标志**：优先用 `sync/atomic`。
- **传递数据所有权、编排多阶段流水线、广播取消或结束信号**：优先用 channel。
- **避免值拷贝锁**：包含 `sync.Mutex` 的结构体不要按值传递，始终传指针。

## 4. 控制层：context

`context.Context` 接口负责沿着调用链向下传递三类信息：**取消信号**、**截止时间**以及**请求级元数据**。多个 context 通过派生关系连成一棵树，**父节点取消时，所有后代节点会同步收到取消信号**。

{% include diagrams/go-context.html %}

最常用的四个构造函数：

| 函数 | 作用 |
| --- | --- |
| `context.Background()` | 空根节点，通常只用在 `main`、测试或独立后台任务的起点 |
| `context.WithCancel(parent)` | 返回子 context 与手动取消函数 `cancel` |
| `context.WithTimeout(parent, d)` | 超过指定时长 `d` 后自动触发取消 |
| `context.WithValue(parent, key, val)` | 附带跨层透传的请求级数据（如 trace ID、用户身份） |

使用 `context` 时遵循两条约定：

- 把 `ctx context.Context` 固定作为函数的第一个参数一路显式传递，不要塞进结构体字段长期保存。
- 只要调用了 `WithCancel`、`WithTimeout` 或 `WithDeadline`，就必须确保调用返回的 `cancel` 函数（通常紧跟一行 `defer cancel()`），避免定时器和父子引用泄漏。

## 5. 常用并发模式

工程里的 Go 并发代码，大多可以归结为**扇出扇入**、**流水线**和**固定 worker 池**三种骨架，再叠加上超时控制、并发限流与优雅退出。

{% include diagrams/go-patterns.html %}

### 模式一：固定 worker 池

当任务数量很多、需要限制并发度时，启动固定数量的 worker 从同一个 `jobCh` 消费任务：

```go
func workerPool(ctx context.Context, jobs []Job) []Result {
    jobCh := make(chan Job)
    resCh := make(chan Result, len(jobs)) // 缓冲区足够大，发送方不会阻塞

    var wg sync.WaitGroup
    for range runtime.GOMAXPROCS(0) { // worker 数量等于可用 CPU 核数
        wg.Add(1)
        go func() {
            defer wg.Done()
            for j := range jobCh { // jobCh 关闭后循环自然结束
                resCh <- do(ctx, j)
            }
        }()
    }

    go func() {
        defer close(jobCh) // 始终由发送方关闭
        for _, j := range jobs {
            jobCh <- j
        }
    }()

    wg.Wait()    // 等待所有 worker 退出
    close(resCh) // 此时不会再有新的写入

    out := make([]Result, 0, len(jobs))
    for r := range resCh {
        out = append(out, r)
    }
    return out
}
```

### 模式二：流水线（Pipeline）

每个处理阶段单独运行在 goroutine 中，通过只读 channel 向下游吐出结果，同时监听 `ctx.Done()` 防止下游提前退出导致上游永久阻塞：

```go
// gen 把输入切片逐个送入 channel
func gen(ctx context.Context, nums []int) <-chan int {
    out := make(chan int)
    go func() {
        defer close(out)
        for _, n := range nums {
            select {
            case out <- n:
            case <-ctx.Done(): // 下游取消时及时退出
                return
            }
        }
    }()
    return out
}

// sq 从上游读取数据并做平方加工
func sq(ctx context.Context, in <-chan int) <-chan int {
    out := make(chan int)
    go func() {
        defer close(out)
        for n := range in {
            select {
            case out <- n * n:
            case <-ctx.Done():
                return
            }
        }
    }()
    return out
}

// 串联两个阶段并消费最终结果
for n := range sq(ctx, gen(ctx, []int{1, 2, 3})) {
    fmt.Println(n)
}
```

### 模式三：限时等待

```go
select {
case res := <-resultCh:
    use(res)
case <-time.After(2 * time.Second):
    return errors.New("timeout")
}
```

### 模式四：用带缓冲 channel 限制并发数

只需要简单限制同时运行的任务上限时，带缓冲的 `chan struct{}` 就能充当轻量信号量：

```go
sem := make(chan struct{}, 10) // 最多允许 10 个任务同时执行
var wg sync.WaitGroup
for _, t := range tasks {
    wg.Add(1)
    go func() {
        defer wg.Done()
        sem <- struct{}{}        // 达到上限时在此等待
        defer func() { <-sem }() // 执行完释放名额
        run(t)
    }()
}
wg.Wait()
```

### 模式五：取消清理与进程优雅退出

```go
// ctx 被取消时执行回调，常用于关闭连接或释放外部资源
stop := context.AfterFunc(ctx, func() { cleanup() })
defer stop()

// 监听 Ctrl+C 或 SIGTERM，收到信号后自动取消 ctx
ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
defer stop()
<-ctx.Done() // 阻塞到收到退出信号，再执行收尾逻辑
```

## 6. 延伸对照：与传统多线程模型（以 Java 为例）

如果平时熟悉线程池与锁库驱动的并发模型，可以按下面这张映射表快速建立直觉：

| Java 常见原语 | Go 中的常见对应做法 |
| --- | --- |
| `new Thread().start()` / 虚拟线程 | `go f()` |
| `ExecutorService`（线程池） | 通常直接 `go`；需要限流时用 worker 池或信号量 channel |
| `Future` / `CompletableFuture` | 用 channel 回传结果，或使用 `golang.org/x/sync/errgroup` |
| `Future.cancel()` / `Thread.interrupt()` | `context` 的取消与超时传播 |
| `BlockingQueue` | 有缓冲 channel |
| `SynchronousQueue` | 无缓冲 channel |
| `CountDownLatch` | `sync.WaitGroup` |
| `Semaphore` | 带缓冲 channel，或 `golang.org/x/sync/semaphore` |
| `ReentrantLock` | `sync.Mutex`（不可重入） |
| `ReadWriteLock` | `sync.RWMutex` |
| `Condition` | `sync.Cond` |
| `AtomicLong` / `volatile` | `sync/atomic` |
| `ThreadLocal` | `context.WithValue`（显式传参，而非隐式绑定线程） |

<div class="callout is-warn">
<div class="callout-label">迁移时的常见惯性</div>
<p>从传统多线程语言切到 Go 时，最容易带入两个习惯：一是习惯性为每个模块建线程池，其实 Go 里按需限流即可；二是依赖可重入锁，在 Go 里必须把加锁边界拆清楚，避免同一调用链重复加锁导致死锁。</p>
</div>

## 7. 核心包一览

| 包路径 | 核心能力 | 来源 |
| --- | --- | --- |
| `context` | 取消信号、截止时间、请求级数据透传 | 标准库 |
| `sync` | `Mutex`、`RWMutex`、`WaitGroup`、`Once`、`Cond` | 标准库 |
| `sync/atomic` | 原子整数、原子指针、泛型 `atomic.Pointer` / `atomic.Value` | 标准库 |
| `runtime` | `GOMAXPROCS`、`NumGoroutine`、`Gosched` 等调度器接口 | 标准库 |
| `time` | `After`、`Timer`、`Ticker`，常用于超时与定时触发 | 标准库 |
| `os/signal` | `NotifyContext`，把操作系统信号接入 `context` 生命周期 | 标准库 |
| `runtime/pprof` | 性能与 goroutine 堆栈剖析，用于排查阻塞与泄漏 | 标准库 |
| `golang.org/x/sync/errgroup` | 并发执行一组任务，自动联动 `context` 并收拢首个错误 | 官方扩展包 |
| `golang.org/x/sync/singleflight` | 合并同一时刻对相同 key 的重复请求，防缓存击穿 | 官方扩展包 |
| `golang.org/x/sync/semaphore` | 带权重的信号量实现 | 官方扩展包 |

## 8. 常见坑与排查工具

### 容易踩的坑

- **goroutine 泄漏**：后台 goroutine 阻塞在无人读取或无人写入的 channel 上，永远不会退出。每个后台 goroutine 都应该能被 `ctx.Done()` 或关闭 channel 唤醒退出。
- **多发送方误关 channel**：多个发送方共享同一个 channel 时，不能让任意一个发送方直接 `close`，而应配合 `sync.WaitGroup` 等所有发送方结束后再统一关闭。
- **忘记调用 `cancel`**：创建了 `WithCancel` 或 `WithTimeout` 却忘记 `defer cancel()`，会让定时器和上下文引用一直挂到父 context 结束。
- **`WaitGroup.Add` 放错位置**：必须在 `go` 语句之前调用 `wg.Add(1)`；放进新 goroutine 内部可能导致主流程的 `wg.Wait()` 抢先返回。
- **并发读写原生 `map`**：Go 的内置 `map` 非并发安全，并发读写会直接触发 fatal error（无法被 `recover` 捕获），必须加锁或按场景使用 `sync.Map`。
- **循环变量捕获**：在 Go 1.22 之前，循环内闭包共享同一个迭代变量，需显式复制；Go 1.22 及以上版本每次迭代都会创建独立变量。
- **按值拷贝锁**：含有 `sync.Mutex` 的结构体按值传递会复制锁状态，导致互斥失效。

### 排查与验证工具

| 命令或接口 | 作用 |
| --- | --- |
| `go run -race main.go` | 开启竞态检测，在运行期捕获未受保护的并发读写 |
| `go test -race ./...` | 在单测阶段启用竞态检测，建议作为 CI 常驻项 |
| `go vet ./...` | 静态扫描，可提前发现锁值拷贝、漏调 `cancel` 等问题 |
| `runtime.NumGoroutine()` | 监控运行中的 goroutine 数量，若持续单调上涨通常存在泄漏 |

需要注意的是，`-race` 会带来一定的运行期开销，而且只能捕获“在测试中真实并发执行到”的竞争路径；单测通过 `-race` 是必要防线，但不能替代清晰的并发边界设计。
