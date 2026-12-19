# 构建链路记录

构建环境：Ubuntu 26.04.1 LTS / aarch64 / glibc 2.43，运行在 PRoot 容器内（无特权、无 KVM）。
以下每一步都是在这台机器上实际执行过的，遇到的三处非标准问题附了绕行方式。

## 1. 工具链

| 组件 | 版本 | 说明 |
| --- | --- | --- |
| Flutter | 3.47.7 | Dart 3.13.5，aarch64 原生可运行 |
| JDK | OpenJDK 17.0.21 | `JAVA_HOME=/usr/lib/jvm/java-17-openjdk-arm64` |
| Gradle | 9.3.1 | 仓库 wrapper，`distributionUrl` 指向腾讯镜像 |
| Android SDK | compileSdk 36 / build-tools 36.0.0 | `aapt2`、`zipalign`、`adb` 换成 ARM64 静态版 |
| NDK | 28.2.13676358 | 官方 NDK 的 clang 本身就是 aarch64 原生二进制，无需 qemu |
| CMake / Ninja | 3.31.7 / 1.12.1 | 软链进 `$ANDROID_HOME/cmake/3.22.1/bin/`，供 `:jni` 模块使用 |

环境变量（构建时必须显式给出，且要清掉 Taixu 注入的 NDK 变量，否则 AGP 会因
`android.ndkVersion` 与 `android.ndkPath` 版本不一致而拒绝配置）：

```sh
export PATH=/root/flutter-3.47.7/bin:/root/android/sdk/cmdline-tools/latest/bin:/usr/lib/jvm/java-17-openjdk-arm64/bin:$PATH
export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-arm64
export ANDROID_HOME=/root/android/sdk
export ANDROID_SDK_ROOT=/root/android/sdk
export ANDROID_NDK_HOME=/root/android/sdk/ndk/28.2.13676358
export ANDROID_NDK_ROOT=/root/android/sdk/ndk/28.2.13676358
unset TAIXU_NDK_PATH TAIXU_NDK_VERSION
```

## 2. AOT：在 aarch64 宿主上跑 x86_64 的 gen_snapshot

Flutter 只为 `linux-x64` 宿主发布 `gen_snapshot`：

```
bin/cache/artifacts/engine/android-arm64-release/
└── linux-x64/gen_snapshot        # x86-64 ELF，这是官方唯一的宿主产物
```

`flutter build apk --release` 会去找 `android-arm64-release/linux-arm64/gen_snapshot`，缺失即报
`Failed to find ... gen_snapshot in the search path`。

绕行：取 Ubuntu arm64 版 `qemu-user`，把 Linux 版 qemu 解包出来（不安装到系统）：

```sh
curl -fsSL -o qemu-user.deb \
  http://ports.ubuntu.com/ubuntu-ports/pool/universe/q/qemu/qemu-user_9.2.1+ds-1ubuntu5.2_arm64.deb
dpkg-deb -x qemu-user.deb qemux          # qemux/usr/bin/qemu-x86_64，aarch64 静态二进制
cp qemux/usr/bin/qemu-x86_64 /root/tools/qemu-x86_64
```

再给 Flutter 补上它期望的宿主路径，内容是一个转发脚本：

```sh
D=/root/flutter-3.47.7/bin/cache/artifacts/engine/android-arm64-release/linux-arm64
mkdir -p "$D"
cat > "$D/gen_snapshot" <<'EOF'
#!/bin/sh
exec /root/tools/qemu-x86_64 -L /opt/x86_64-sysroot \
  /root/flutter-3.47.7/bin/cache/artifacts/engine/android-arm64-release/linux-x64/gen_snapshot "$@"
EOF
chmod +x "$D/gen_snapshot"
"$D/gen_snapshot" --version     # Dart SDK version: 3.13.5 ...
```

`-L` 指向一份 x86-64 glibc 运行时（`/opt/x86_64-sysroot`），因为 `gen_snapshot` 是动态链接的。

产物校验：生成的 `lib/arm64-v8a/libapp.so` 必须是 ARM aarch64 ELF：

```sh
file libapp.so
# ELF 64-bit LSB shared object, ARM aarch64, version 1 (SYSV), dynamically linked, ...
```

## 3. 运行环境包（runtime bundle）

内置运行环境与 App 版本绑定，**不能跨版本混用**：manifest 里记着 rootfs 与各 JNI 库的
大小和 SHA-256，版本对不上会在启动阶段被摘要校验拦下，界面提示「运行环境包不完整」。
2.1.2 的 rootfs 为 `rootfs-arm64-v8a.tar.xz`（201,202,480 字节），
`runtimeVersion` 是 `r17-dsh0.3.0-rc.2-node24.22.3-ubuntu24.04.5-72739893f2a6`，
manifest 为 schema 1（`rootfs` / `rootfsBytes` / `rootfsSha256` + `jniLibs` 四项）。

因此从官方 `dsh-go-2.1.2-arm64.apk` 里取出对应文件，放到构建期望的位置：

```
runtime/out/arm64-v8a/assets/runtime/{manifest.json, rootfs-arm64-v8a.tar.xz, licenses/*}
runtime/out/arm64-v8a/jniLibs/arm64-v8a/{libproot.so, libproot-loader.so, libtalloc.so, libandroid-shmem.so}
runtime/out-tawcroot/jniLibs/arm64-v8a/libtawcroot.so
```

`app/android/app/build.gradle.kts` 的 `sourceSets` 就是这么接的（arm64 flavor 的 assets 与 jniLibs
分别指向 `runtime/out/arm64-v8a/{assets,jniLibs}`，main 的 jniLibs 指向 `runtime/out-tawcroot/jniLibs`）。

校验：

```sh
python3 -I tooling/check_runtime_bundle.py arm64
# runtime verified: arm64 (arm64-v8a), schema 1, 5 files
```

注意 `tooling/build-apk.sh` 在 `runtime/tawcroot/build.py` 失败时会 `rm -rf runtime/out-tawcroot`；
该脚本只接受 x86_64 宿主（`unsupported build host linux/aarch64`），所以在 aarch64 上必须绕过它，
直接调用 `flutter build`，并把官方 `libtawcroot.so` 留在原位。

## 4. AAB 与 APK

`flutter build apk --release --flavor arm64` 在这台机器上产出的 APK **缺少
`AndroidManifest.xml` 与 `resources.arsc`**（455 个条目，`aapt2 dump badging` 报
`could not identify format of APK`）。已排除以下原因：

- 不是中断残留：`app/build` 整体删除后干净重建，现象一致；
- 不是资源压缩：`shrink=false`（关闭 R8 / 资源裁剪）后重建，现象一致；
- 不是 st RSA 问题：debug 变体产物完整（994+ 条目，含 manifest 与 arsc）。

工程用的是 AGP 9.1.0（`settings.gradle.kts`），配合 `android.newDsl=false` 兼容开关；
中间产物里 `packaged_manifests/arm64Release/.../AndroidManifest.xml` 与
`shrunk_resources_binary_format/...ap_`（含 manifest 与 arsc）都存在，是最终打包步骤丢的。

绕行：走 AAB，再用 bundletool 转成通用 APK。

构建前先重新生成本地化类（root 通道新增了文案；跳过这步会因为缺少
`l10n.androidShellRoot*` getter 而编译失败）：

```sh
cd app && python3 tool/l10n_merge.py
```

```sh
# 1) 出 AAB（bundle 打包路径不受影响，AAB 内含 base/manifest/AndroidManifest.xml 与 base/resources.pb）
flutter build appbundle --release --flavor arm64 --target-platform android-arm64 \
  --build-name 1.8.1 --build-number 12100500 \
  --dart-define=DSH_APP_VERSION=1.8.1+12100500

# 2) 转通用 APK（bundletool 1.18.3）
java -jar bundletool.jar build-apks \
  --bundle=app-arm64-release.aab \
  --output=app-universal.apks \
  --mode=universal \
  --aapt2=$ANDROID_HOME/build-tools/36.0.0/aapt2 \
  --ks=$HOME/.android/debug.keystore \
  --ks-pass=pass:android --ks-key-alias=androiddebugkey --key-pass=pass:android

# 3) 取出 universal.apk
unzip app-universal.apks universal.apk
```

另外两处容器小坑：`cmdline-tools/latest/bin/apkanalyzer` 需要 `chmod 755` 才能被 flutter 调用；
`github.com` 的 DNS 在这台机器上不稳定，下载 bundletool 时用 `--resolve` 指定 IP。

## 5. 产物校验

```sh
python3 - <<'PY'
import zipfile
z = zipfile.ZipFile('universal.apk')
n = z.namelist()
print('entries:', len(n))
for k in ('AndroidManifest.xml', 'resources.arsc'):
    print(k, k in n)
print('res entries:', len([x for x in n if x.startswith('res/')]))
print('libapp.so:', [z.getinfo(x).file_size for x in n if x.endswith('libapp.so')])
print('runtime:', [x for x in n if x.startswith('assets/runtime')])
PY
```

实际输出：

```
entries: 757
AndroidManifest.xml True
resources.arsc True
res entries: 300
libapp.so: [52233096]
runtime: ['assets/runtime/licenses/...', 'assets/runtime/manifest.json', 'assets/runtime/rootfs-arm64-v8a.tar.xz']
```

`rootfs-arm64-v8a.tar.xz` 为 `compress_type 0`（未压缩）——安装器要按资产长度读取，必须保持不压缩；
`AndroidManifest.xml` 与 `classes.dex` 为 deflate。

```sh
$ANDROID_HOME/build-tools/36.0.0/aapt2 dump badging universal.apk | head -n 1
# package: name='io.github.ccch1mneyyy.dsh_app' versionCode='<构建分钟>' versionName='1.8.1' ...

$ANDROID_HOME/build-tools/36.0.0/apksigner verify --print-certs universal.apk | head -n 1
# Signer #1 certificate DN: C=US, O=Android, CN=Android Debug
```

## 6. 签名

仓库没有 `key.properties`，`app/android/app/build.gradle.kts:167` 会回退到 debug 签名
（`signingConfig = signingConfigs.getByName(if (keyProps.isEmpty) "debug" else "release")`）。
因此这个 release 包的签名是 `CN=Android Debug`，与上游正式包不同，安装前必须先卸载旧版本。
