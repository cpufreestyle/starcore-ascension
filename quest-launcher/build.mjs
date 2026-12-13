#!/usr/bin/env node
// 构建「点一下就打开糖果 MR」的 Quest 桌面图标 APK（不依赖 Gradle，只用本机 Android SDK）。
//
// 为什么不用 Gradle：本机到 Google Maven 不一定通，而这个 APK 只需要
//   Activity + intent-filter + 图标，aapt2 / d8 / zipalign / apksigner 就够，链路越短越可控。
// 为什么出两个 APK 而不是一个 APK 两个入口：Meta universal launcher 通常只按应用主入口出一个图标，
//   两个不同 applicationId 才是「两个真图标」的确定做法。
//
// 用法：node quest-launcher/build.mjs [--sdk=/path/to/sdk] [--out=quest-launcher/dist]
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.split('=').slice(1).join('=') : d; };
const HOME = process.env.HOME;
const SDK = arg('sdk') || (fs.existsSync(path.join(HOME, 'Library/Android/sdk')) ? path.join(HOME, 'Library/Android/sdk') : process.env.ANDROID_HOME);
if (!SDK || !fs.existsSync(SDK)) { console.error('找不到 Android SDK，用 --sdk= 指定'); process.exit(1); }
const BT = fs.readdirSync(path.join(SDK, 'build-tools')).sort().pop();
const TOOLS = Object.fromEntries(['aapt2', 'aapt', 'd8', 'zipalign', 'apksigner'].map((t) => [t, path.join(SDK, 'build-tools', BT, t)]));
const PLATFORMS = fs.readdirSync(path.join(SDK, 'platforms')).sort();
const PLATFORM = [...PLATFORMS].reverse().find((p) => Number(p.split('-')[1]) <= 36) || PLATFORMS.pop();
const ANDROID_JAR = path.join(SDK, 'platforms', PLATFORM, 'android.jar');
const OUT = path.resolve(ROOT, arg('out', 'quest-launcher/dist'));
const WORK = path.resolve(ROOT, 'quest-launcher/.build');
const KS = path.join(WORK, 'candy-debug.keystore');

const TARGETS = [
  {
    name: 'candy-mr-online',
    pkg: 'com.cpufreestyle.candy.mr',
    label: '糖果 MR',
    // 脱机可用：头显自己联网就能进，适合现场演示
    url: 'https://cpufreestyle.github.io/candy-match3-mr/webxr/candy.html?probe=1',
    icon: 'online',
    versionCode: 1,
  },
  {
    name: 'candy-mr-local',
    pkg: 'com.cpufreestyle.candy.mr.dev',
    label: '糖果 MR·本地',
    // 只在 Mac 连着 + adb reverse + 站点服务在跑时有效；改代码立刻生效，不用推 Pages
    url: 'http://localhost:8080/webxr/candy.html?probe=1',
    icon: 'local',
    versionCode: 1,
  },
];
const MIN_SDK = 29;      // Quest 地平线系统基于 Android 10
const TARGET_SDK = 33;   // 不追新，避开 Android 14 的前台服务/隐式 intent 变化

const sh = (cmd, args, opt = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opt });
  if (r.status !== 0) { console.error(`✘ ${path.basename(cmd)} ${args.slice(0, 3).join(' ')}…\n${(r.stderr || r.stdout || '').slice(0, 1200)}`); process.exit(1); }
  return (r.stdout || '') + (r.stderr || '');
};

fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

// 调试用 keystore：只为 sideload，不属于仓库内容（.build/ 已 gitignore）
if (!fs.existsSync(KS)) {
  sh('keytool', ['-genkeypair', '-v', '-keystore', KS, '-storepass', 'android', '-keypass', 'android',
    '-alias', 'candy-debug', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000',
    '-dname', 'CN=Candy MR Dev, OU=GameJam, O=cpufreestyle, L=CN, S=CN, C=CN']);
  console.log('已生成调试 keystore', path.relative(ROOT, KS));
}

const pkgPath = (pkg) => pkg.split('.').join('/');

for (const t of TARGETS) {
  const dir = path.join(WORK, t.name);
  fs.mkdirSync(path.join(dir, 'res'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'java', pkgPath(t.pkg)), { recursive: true });
  fs.mkdirSync(path.join(dir, 'classes'), { recursive: true });
  console.log(`\n=== ${t.label} (${t.pkg}) ===`);

  // 1) 图标
  const iconDir = path.join(dir, 'icon');
  fs.mkdirSync(iconDir, { recursive: true });
  sh('python3', [path.join(ROOT, 'quest-launcher/make-icon.py'), t.icon, iconDir]);
  for (const [dpi, ] of [['mdpi'], ['hdpi'], ['xhdpi'], ['xxhdpi'], ['xxxhdpi']]) {
    const dst = path.join(dir, 'res', `mipmap-${dpi}`);
    fs.mkdirSync(dst, { recursive: true });
    fs.copyFileSync(path.join(iconDir, `ic_launcher-${dpi}.png`), path.join(dst, 'ic_launcher.png'));
  }

  // 2) Manifest：MAIN/LAUNCHER 入口 + 显式声明可查询浏览器（Android 11+ 包可见性）
  fs.writeFileSync(path.join(dir, 'AndroidManifest.xml'), `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${t.pkg}">
  <queries>
    <intent>
      <action android:name="android.intent.action.VIEW" />
      <category android:name="android.intent.category.BROWSABLE" />
      <data android:scheme="https" />
    </intent>
  </queries>
  <application android:label="${t.label}" android:icon="@mipmap/ic_launcher" android:allowBackup="false" android:hasFragileUserData="true">
    <activity android:name=".OpenURLActivity" android:exported="true" android:theme="@android:style/Theme.Translucent.NoTitleBar">
      <intent-filter>
        <action android:name="android.intent.action.MAIN" />
        <category android:name="android.intent.category.LAUNCHER" />
        <!-- VR 启动器识别这一行，缺了只会出现在「未知来源」列表里 -->
        <category android:name="android.intent.category.INFO" />
      </intent-filter>
    </activity>
    <!-- Quest 启动器按这个元数据决定「普通应用」还是「未知来源」：
         没有它，图标只进 应用库 → 未知来源，且首次拉起弹非官方确认框。 -->
    <meta-data android:name="com.oculus.supportedDevices" android:value="all" />
    <meta-data android:name="com.oculus.hardware.required" android:value="false" />
  </application>
</manifest>
`);

  // 3) 唯一逻辑：把 URL 换成 ACTION_VIEW 丢给浏览器
  fs.writeFileSync(path.join(dir, 'java', pkgPath(t.pkg), 'OpenURLActivity.java'),
`package ${t.pkg};

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.widget.Toast;

public class OpenURLActivity extends Activity {
  private static final String URL = "${t.url}";

  @Override protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    try {
      Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(URL));
      i.addCategory(Intent.CATEGORY_BROWSABLE);
      i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      startActivity(i);
    } catch (ActivityNotFoundException e) {
      Toast.makeText(this, "没找到可用的浏览器（Quest Browser 是否已启用？）", Toast.LENGTH_LONG).show();
    }
    finish();
  }
}
`);

  // 4) 资源编译 + 链接
  // 注意：aapt2 compile 的 -o 给目录时不打印路径，所以统一输出成一个 zip 再喂给 -R
  const resZip = path.join(dir, 'compiled.zip');
  sh(TOOLS.aapt2, ['compile', '--dir', path.join(dir, 'res'), '-o', resZip]);
  sh(TOOLS.aapt2, ['link', '-I', ANDROID_JAR, '--manifest', path.join(dir, 'AndroidManifest.xml'),
    '-R', resZip,
    '--min-sdk-version', String(MIN_SDK), '--target-sdk-version', String(TARGET_SDK),
    '--version-code', String(t.versionCode), '--version-name', '1.0', '-o', path.join(dir, 'base.apk')]);

  // 5) Java → class → dex
  // 本机默认 javac 是 JDK 27，已禁止 -target 17 配 -bootclasspath；Android 编译要的是 android.jar 当平台类，
  // 所以优先找 JDK 17（AGP 同期版本），并把三种编译姿势都试一遍，成功用哪个会打印出来。
  const JAVAC = [process.env.JAVAC, '/opt/homebrew/opt/openjdk@17/bin/javac',
    '/opt/homebrew/opt/openjdk@21/bin/javac',
    spawnSync('/usr/libexec/java_home', ['-v', '17'], { encoding: 'utf8' }).stdout.trim() + '/bin/javac',
    'javac'].filter((c) => c && (c.startsWith('/') ? fs.existsSync(c) : true));
  const SRC = path.join(dir, 'java', pkgPath(t.pkg), 'OpenURLActivity.java');
  const STRATS = [
    ['-source', '11', '-target', '11', '-bootclasspath', ANDROID_JAR],
    ['--release', '11', '-classpath', ANDROID_JAR],
    ['-classpath', ANDROID_JAR],
  ];
  let built = null, lastErr = '';
  outer: for (const javac of JAVAC) {
    for (const strat of STRATS) {
      const r = spawnSync(javac, [...strat, '-nowarn', '-d', path.join(dir, 'classes'), SRC], { encoding: 'utf8' });
      if (r.status === 0) { built = `${javac} ${strat[0]}${strat[1] ? ' ' + strat[1] : ''}`; break outer; }
      lastErr = r.stderr || lastErr;
    }
  }
  if (!built) { console.error('javac 全部失败：\n' + lastErr); process.exit(1); }
  console.log('javac:', built);
  sh(TOOLS.d8, ['--min-api', String(MIN_SDK), '--lib', ANDROID_JAR, '--output', dir,
    ...fs.readdirSync(path.join(dir, 'classes', pkgPath(t.pkg))).map((f) => path.join(dir, 'classes', pkgPath(t.pkg), f))]);

  // 6) dex 塞进 APK → 对齐 → 签名
  sh('zip', ['-q', path.join(dir, 'base.apk'), 'classes.dex'], { cwd: dir });
  sh(TOOLS.zipalign, ['-f', '4', path.join(dir, 'base.apk'), path.join(dir, 'aligned.apk')]);
  const apk = path.join(OUT, `${t.name}.apk`);
  sh(TOOLS.apksigner, ['sign', '--ks', KS, '--ks-key-alias', 'candy-debug', '--ks-pass', 'pass:android',
    '--key-pass', 'pass:android', '--out', apk, path.join(dir, 'aligned.apk')]);
  sh(TOOLS.apksigner, ['verify', apk]);

  // 7) 自证：包名 / 标签 / 入口 / 体积（这些是不插头显也能确认的部分）
  const badging = sh(TOOLS.aapt, ['dump', 'badging', apk]);
  const pick = (re) => (badging.match(re) || [,'?'])[1];
  console.log(`  package    = ${pick(/package: name='([^']+)'/)}`);
  console.log(`  label      = ${pick(/application-label:'([^']+)'/)}`);
  console.log(`  launcher   = ${pick(/launchable-activity: name='([^']+)'/)}`);
  console.log(`  icon       = ${pick(/application-icon-480:'([^']+)'/)}`);
  console.log(`  apk        = ${path.relative(ROOT, apk)}  ${(fs.statSync(apk).size / 1024).toFixed(0)}KB`);
}

console.log(`
产物在 ${path.relative(ROOT, OUT)}/
装机：adb install -r quest-launcher/dist/candy-mr-online.apk && adb install -r quest-launcher/dist/candy-mr-local.apk
（或 node scripts/deploy-quest.mjs --shortcuts=install，会连装带映射一起做）`);
