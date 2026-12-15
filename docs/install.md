# 在 Linux 电脑上安装

准备 Git、Go 1.27、Node.js 24 和 npm。以下命令在终端里执行。第一次安装需要联网。

## 下载安装

~~~sh
git clone https://github.com/marloweeeeeee/pianke-app.git
cd pianke-app
npx -y pnpm@11.0.1 install --frozen-lockfile
npm run build
go build -o bin/pianke ./cmd/pianke
~~~

## 启动

记录和附件保存在主目录下的 Pianke 目录，和程序分开。首次使用请选择全新的空目录。如果该路径已经存放其他文件，请换个名字，并在后续命令中使用同一路径。

在项目目录执行下面两行。

~~~sh
mkdir -p -m 700 "$HOME/Pianke"
./bin/pianke -data "$HOME/Pianke"
~~~


打开 [http://127.0.0.1:5231](http://127.0.0.1:5231)，创建自己的账号。密码至少 10 个字符，请妥善保存，片刻没有邮件找回功能。

写一条测试记录，发布后刷新。还能看到它，就可以开始了。

## 下次怎么打开？

在终端按 Ctrl+C 停止。下次进入 pianke-app 目录，再执行启动命令即可，无需重新安装。若突然出现创建账号页面，先检查是否用错数据目录。

本机模式只适合可信的个人电脑。不要把端口转发到公网。想在手机上访问，请看[服务器安装](../deploy/README.md)。
