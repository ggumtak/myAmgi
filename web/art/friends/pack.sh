#!/usr/bin/env bash
# Blender output lives outside the app. Ship only transparent WebP stills and 5x4 atlases.
set -eu
work="${1:?pack.sh <render-directory>}"
to="$(dirname "$0")/../../public/friends"
mkdir -p "$to"
for still in "$work"/hi/*.png; do
  name="$(basename "$still" .png)"
  if [[ "$name" != split && "$still" -nt "$to/$name.webp" ]]; then
    magick "$still" -strip -quality 91 -define webp:method=5 "$to/$name.webp"
  fi
done
for last in "$work"/motion/*-20.png; do
  [[ -f "$last" ]] || continue
  name="$(basename "$last" -20.png)"
  if [[ "$last" -nt "$to/$name-wave.webp" ]]; then
    magick montage "$work/motion/$name-"{01..20}.png -tile 5x4 -geometry +0+0 \
      -background none -strip -quality 84 -define webp:method=5 "$to/$name-wave.webp"
  fi
done
