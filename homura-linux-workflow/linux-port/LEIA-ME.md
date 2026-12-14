# HomuraOS sobre Linux
Descompacte na RAIZ do repositório do Homura (sobrescreve lib/yutani.c, lib/text.c, apps/compositor.c).
- `linux-port/build.sh`  compila a SweetBliss UI (compositor, painel, terminal, apps) com glibc -> `build-linux/`
- `sudo linux-port/mkiso.sh`  gera `homuraos-linux.iso` (Ubuntu 24.04 + kernel Linux + SweetBliss). Login do sistema: homura/homura
- `.github/workflows/build-iso.yml`  faz tudo no GitHub Actions e publica a ISO como artefato.
Apps do Linux: o Xephyr já vai na ISO (abre X11 em janela); integração ao menu do painel ainda não feita.
Problemas conhecidos: `file-browser --wallpaper` dá segfault (papel de parede); painel ainda não confirmado visualmente; teclado/mouse reais e /dev/fb0 reais não testados.
