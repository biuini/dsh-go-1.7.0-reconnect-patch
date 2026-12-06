# 高刷新率下界面动效的 GPU 优化

## 现象

在 120 Hz 屏幕上打开「设置 → 性能 → 界面效果 → 界面动效 / 灵动动效」后，GPU 占用明显偏高；
把系统刷新率改成 30 Hz，占用立刻降下来。动效关掉时没有这个问题。

## 根因

两件事叠在一起：

1. `app/lib/performance/refresh_rate.dart` 的 `RefreshRateService` 在 Android 上只要
   `addPersistentFrameCallback` 收到**任意一帧**就调用 `setFrameActive(true)` 申请最高刷新率。
   常驻动画会让帧一直来，屏幕就一直钉在 120 Hz。
2. 最吃 GPU 的两个常驻效果**没有绘制节流**：
   - `app/lib/ui/fx/metal/metal_shader.dart` 的 `MetalState._tick()`：Ticker 每 vsync 调一次
     `repaint.notify()`，每次都把 `metal_liquid.frag` 片段着色器重新跑一遍，并叠加
     `saveLayer`；
   - `app/lib/ui/fx/voice_glow/voice_beam.dart` 的 `_VoiceBeamState._tick()`：Ticker 每 vsync
     重画多层 `ImageFilter.blur` + `saveLayer` 的光晕。

在 120 Hz 下，这两个效果每秒提交 120 次重绘；30 Hz 下只有 30 次，所以占用差 4 倍。
上游其实已经有同类节流（`voice_ring.dart` 限 62 fps、`border_beam.dart` 的呼吸限 30 fps），
只是漏掉了这两个最贵的组件。

## 修补

补丁 `patches/0002-ambient-motion-frame-cap.patch`，改两个文件：

| 文件 | 改动 | 交互影响 |
| --- | --- | --- |
| `metal_shader.dart` | 环境材质动画的重绘上限 **30 fps**；`busy`（手指按下、弯曲回弹）时仍逐帧绘制 | 跟手的手势保持 120 Hz 画质；只有缓慢游走的光泽降到 30 fps |
| `voice_beam.dart` | 光晕重绘上限 **60 fps**；引擎状态仍在每个 tick 推进 | 音量包络、淡入淡出的时间不受影响，只是少画一半的帧 |

两个节流都只拦住「画」，不拦住「算」：`clockMs` / `wallMs` / `_engine.step()` 仍按真实
经过时间推进，所以动效的**速度、时长和落点完全不变**，只是省掉了肉眼分辨不出来的中间帧。

阈值集中在两个具名常量，按需调整：

```dart
// metal_shader.dart
static const ambientFrameInterval = Duration(microseconds: 33333); // 30 fps

// voice_beam.dart
static const _paintInterval = Duration(microseconds: 16667);       // 60 fps
```

## 预期效果与验证

- Metal 材质动画的绘制提交：120 次/秒 → 约 30 次/秒（手指交互时临时回到 120）；
- VoiceBeam 光晕：120 次/秒 → 约 60 次/秒；
- 系统刷新率仍可以是 120 Hz —— 滚动、页面转场、按压反馈这些短动画不受影响，
  不会像把系统刷新率设成 30 Hz 那样让整台手机都变卡。

验证方式（在装了新包的 OnePlus 13 上）：

```sh
adb shell dumpsys gfxinfo io.github.ccch1mneyyy.dsh_app framestats
# 或在开发者选项里打开 GPU 渲染分析 / GPU 占用叠加层
```

开关「界面动效」前后对比同一页面（建议选有金属质感按钮/徽章的页面，或语音输入页），
观察 GPU 占用和 `Frames rendered` 的速率。

## 构建

`scripts/fetch-upstream.sh` 现在按文件名顺序应用 `patches/*.patch`，所以 0001（断连恢复）
和 0002（本优化）会一起打进源码树。其余步骤完全沿用 [BUILD.md](BUILD.md)。

**注意**：仓库中已发布的 APK 是只含 0001 的旧构建。0002 需要在原 ARM64 构建机上
重新出包才会进入产物；构建完成后按 README 的产物表更新文件名与 SHA-256。

## 未改动

断连恢复语义、遥测、模型调用、授权逻辑、性能模式的默认值与设置项都没有动。
动效开关本身也不变 —— 关掉动效仍然会把 Ticker 停掉，这是上游已有的行为。
