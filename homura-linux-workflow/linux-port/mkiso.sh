#!/bin/bash
# Gera homuraos-linux.iso (Ubuntu 24.04 + kernel Linux + SweetBliss UI). Rodar como root, após linux-port/build.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$PWD; W=${W:-/tmp/homura-iso}; R=$W/rootfs; OUT=${OUT:-$ROOT/homuraos-linux.iso}
rm -rf $W; mkdir -p $R $W/iso/casper $W/iso/boot/grub
debootstrap --variant=minbase --include=systemd-sysv,dbus,udev,casper,linux-image-generic,initramfs-tools,fonts-dejavu-core,xserver-xephyr,x11-utils,network-manager,sudo,locales,kbd,alsa-utils,ca-certificates \
  noble $R http://archive.ubuntu.com/ubuntu
# Homura
mkdir -p $R/opt/homura $R/usr/lib/homura $R/home/homura
cp -r build-linux/bin $R/opt/homura/bin
cp build-linux/plugins/*.so $R/usr/lib/homura/
cp linux-port/rootfs/homura-start $R/usr/lib/homura/ && chmod +x $R/usr/lib/homura/homura-start
cp -rn base/usr/share/. $R/usr/share/
for f in panel.menu kbd.conf weather.json msk.conf; do [ -f base/etc/$f ] && cp base/etc/$f $R/etc/ || true; done
cp -a base/home/local/. $R/home/homura/
cp linux-port/rootfs/*.service $R/etc/systemd/system/
echo "homura" > $R/etc/hostname
printf 'NAME="HomuraOS"\nPRETTY_NAME="HomuraOS (Linux)"\nID=homuraos\nID_LIKE=ubuntu\n' > $R/etc/os-release
mount --bind /dev $R/dev; mount -t proc proc $R/proc; mount -t sysfs sys $R/sys
trap 'umount -l $R/dev $R/proc $R/sys 2>/dev/null || true' EXIT
chroot $R /bin/bash -euxc '
 echo "/usr/lib/homura" > /etc/ld.so.conf.d/homura.conf && ldconfig
 useradd -m -s /bin/bash -G video,input,audio,tty,sudo homura 2>/dev/null || true
 echo "homura:homura" | chpasswd
 systemctl enable homura-input.service homura-session.service
 systemctl set-default multi-user.target
 apt-get clean'
cp $R/boot/vmlinuz-* $W/iso/casper/vmlinuz; cp $R/boot/initrd.img-* $W/iso/casper/initrd
umount -l $R/dev $R/proc $R/sys || true; trap - EXIT
rm -rf $R/var/lib/apt/lists/* $R/boot/*
mksquashfs $R $W/iso/casper/filesystem.squashfs -comp xz -noappend
cat > $W/iso/boot/grub/grub.cfg <<'G'
set timeout=3
menuentry "HomuraOS (Linux)" { linux /casper/vmlinuz boot=casper quiet video=1280x720 ; initrd /casper/initrd }
menuentry "HomuraOS (modo seguro)" { linux /casper/vmlinuz boot=casper nomodeset ; initrd /casper/initrd }
G
grub-mkrescue -o "$OUT" $W/iso -- -volid HOMURAOS
echo "ISO: $OUT"
