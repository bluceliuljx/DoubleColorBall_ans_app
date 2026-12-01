#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
keystore_helper.py — 生成 release 签名密钥 + 本地签名属性文件

为什么需要它:
  · 密码不能硬编码在 build.gradle / build_apk.bat 里 —— 那些文件是要提交到
    GitHub 的,硬编码等于把凭据公开
  · 密钥与密码都只落在本机(默认 D:\\buildtools),属性文件加入 .gitignore
  · 密码现场随机生成,不落在任何脚本里

用法:
    python keystore_helper.py                 # 生成密钥(若不存在)+ 属性文件
    python keystore_helper.py --show          # 只打印当前配置
"""
import io
import os
import secrets
import string
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
PROPS = os.path.join(HERE, "ssq-signing.properties")
DEFAULT_KS = r"D:\buildtools\ssq-release.jks"
ALIAS = "ssq"


def rand_pw(n=20):
    alpha = string.ascii_letters + string.digits
    return "".join(secrets.choice(alpha) for _ in range(n))


def keytool():
    java_home = os.environ.get("JAVA_HOME", "")
    cand = os.path.join(java_home, "bin", "keytool.exe")
    if os.path.exists(cand):
        return cand
    for p in (r"D:\buildtools\jdk17\bin\keytool.exe",
              r"C:\buildtools\jdk17\bin\keytool.exe"):
        if os.path.exists(p):
            return p
    return "keytool"


def main():
    if "--show" in sys.argv:
        if os.path.exists(PROPS):
            with io.open(PROPS, encoding="utf-8") as f:
                for line in f:
                    k = line.split("=", 1)[0]
                    v = line.split("=", 1)[1] if "=" in line else ""
                    print(f"  {k} = " + ("*" * len(v) if "assword" in k else v))
        else:
            print("  (还没有 ssq-signing.properties)")
        return 0

    ks = os.environ.get("SSQ_STORE_FILE", DEFAULT_KS)
    if not os.path.exists(ks):
        os.makedirs(os.path.dirname(ks), exist_ok=True)
        pw = rand_pw()
        print(f"生成签名密钥:{ks}")
        cmd = [keytool(), "-genkeypair", "-v",
               "-keystore", ks, "-storepass", pw, "-keypass", pw,
               "-alias", ALIAS, "-keyalg", "RSA", "-keysize", "2048",
               "-validity", "10950",
               "-dname", "CN=SSQ Generator, OU=Research, O=Local, L=NA, ST=NA, C=CN"]
        r = subprocess.run(cmd, capture_output=True, text=True)
        if r.returncode != 0:
            print("[FAIL] keytool 失败:\n" + r.stderr[-800:])
            return 1
        with io.open(PROPS, "w", encoding="utf-8") as f:
            f.write("# 本地签名配置 —— 请勿提交(已在 .gitignore 中)\n")
            f.write(f"storeFile={ks}\n")
            f.write(f"storePassword={pw}\n")
            f.write(f"keyAlias={ALIAS}\n")
            f.write(f"keyPassword={pw}\n")
        os.chmod(PROPS, 0o600)
        print("已写入", PROPS, "(密码随机生成,未打印)")
    else:
        print(f"签名密钥已存在:{ks}")
        if not os.path.exists(PROPS):
            print("[WARN] 找不到 ssq-signing.properties —— "
                  "请删除密钥后重新生成,或手动填写密码")
    return 0


if __name__ == "__main__":
    sys.exit(main())
