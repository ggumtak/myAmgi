#!/usr/bin/env bash
# Blender output lives outside the app. Ship only transparent WebP stills and 5x4 atlases.
set -eu
work="${1:?pack.sh <render-directory>}"
to="$(dirname "$0")/../../public/friends"
mkdir -p "$to"
for still in "$work"/hi/*.png; do
  name="$(basename "$still" .png)"
  if [[ "$name" != split && "$still" -nt "$to/$name.webp" ]]; then
    quality=91
    if [[ "$name" == garden || "$name" == night ]]; then quality=80; fi
    magick "$still" -strip -quality "$quality" -define webp:method=5 "$to/$name.webp"
  fi
done
for last in "$work"/motion/*-20.png; do
  [[ -f "$last" ]] || continue
  name="$(basename "$last" -20.png)"
  if [[ "$last" -nt "$to/$name-wave.webp" ]]; then
    # Keep the original twenty poses. Downsample only during playback, never the still.
    case "$name" in
      reader|cheer) side=192 ;;
      split) side=288 ;;
      *) side=224 ;;
    esac
    magick montage "$work/motion/$name-"{01..20}.png -tile 5x4 -geometry "${side}x${side}+0+0" \
      -background none -strip -quality 81 -define webp:method=5 "$to/$name-wave.webp"
  fi
done
