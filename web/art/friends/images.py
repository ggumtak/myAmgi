"""Blender byte-buffer I/O. Arrays are top-down, straight-alpha sRGB in [0, 1]."""
from math import ceil

import bpy
import numpy as np


def read(path):
    image = bpy.data.images.load(str(path.resolve()), check_existing=False)
    try:
        w,h = image.size
        if not w or not h or image.is_float:
            raise ValueError(f'Expected an 8-bit image: {path}')
        pixels = np.empty((h,w,4), np.float32)
        image.pixels.foreach_get(pixels.ravel())
        return pixels[::-1]
    finally:
        bpy.data.images.remove(image)


def write(path, pixels, quality=91):
    scene = bpy.context.scene
    # The source PNG already includes the studio's Khronos PBR Neutral transform.
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.exposure = 0
    scene.render.dither_intensity = 0
    settings = scene.render.image_settings
    settings.file_format = {'.webp':'WEBP', '.png':'PNG'}[path.suffix]
    settings.color_mode = 'RGBA'
    settings.quality = quality
    h,w,_ = pixels.shape
    image = bpy.data.images.new(path.stem, width=w, height=h, alpha=True)
    try:
        image.alpha_mode = 'STRAIGHT'
        image.pixels.foreach_set(np.clip(pixels[::-1],0,1).ravel())
        image.save_render(str(path.resolve()), scene=scene)
    finally:
        bpy.data.images.remove(image)


def _area(rows, side):
    # Integrate the overlap of input and output pixels, also for non-integer ratios.
    scale = len(rows) / side
    left = np.arange(side)*scale
    out = np.zeros((side,*rows.shape[1:]), np.float32)
    for offset in range(ceil(scale)+1):
        idx = left.astype(int) + offset
        weight = np.minimum(left+scale,idx+1) - np.maximum(left,idx)
        weight = np.maximum(0,weight/scale).astype(np.float32)
        out += rows[idx.clip(max=len(rows)-1)] * weight[:,None,None]
    return out


def resize(pixels, side):
    if pixels.shape[:2] == (side,side):
        return pixels.copy()
    # Average premultiplied samples. Invisible RGB must not darken the outline.
    src = pixels.copy()
    src[:,:,:3] *= src[:,:,3:]
    out = _area(_area(src,side).swapaxes(0,1),side).swapaxes(0,1)
    out[:,:,:3] /= np.maximum(1e-7,out[:,:,3:])
    return out


def _blur(mask, radius):
    """Box filter with a transparent margin and a running sum along each axis."""
    width = 2*radius+1
    for axis in (0,1):
        rows = mask.swapaxes(0,axis)
        sums = np.pad(rows,((radius+1,radius),(0,0))).cumsum(axis=0)
        mask = ((sums[width:]-sums[:-width])/width).swapaxes(0,axis)
    return mask


def contact_shadow(layer, lit, shaded):
    """Place only the local loss of light under a holdout garment, never body RGB."""
    weights = np.array([.24,.65,.11], np.float32)
    diff = (lit[:,:,:3]-shaded[:,:,:3]) @ weights
    loss = diff / (.033 + lit[:,:,:3] @ weights)
    alpha = layer[:,:,3]
    # Limit the shadow to the body near the visible item. The noise floor
    # excludes unrelated path-tracing differences between the two passes.
    falloff = np.minimum(1, _blur(alpha,23)*4)
    shade = np.clip(_blur(loss,1)-.018,0,.47) * falloff
    shade *= lit[:,:,3] * shaded[:,:,3]
    under = (1-alpha) * (np.rint(shade*64)/64)
    combined = np.empty_like(layer)
    combined[:,:,3] = alpha + under
    tint = np.array([.051,.028,.093], np.float32)
    premul = layer[:,:,:3]*alpha[:,:,None] + tint*under[:,:,None]
    combined[:,:,:3] = premul / np.maximum(combined[:,:,3:],1e-7)
    return combined


def atlas(frames, side):
    sheet = np.empty((4*side,5*side,4), np.float32)
    for idx, frame in enumerate(frames):
        y,x = divmod(idx,5)
        sheet[y*side:(y+1)*side,x*side:(x+1)*side] = resize(frame,side)
    return sheet
