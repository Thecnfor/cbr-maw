import type React from 'react';
import { useState } from 'react';

/** 整个对话面板的文件拖放入口；拖离面板才收起提示，避免经过子元素时闪烁。 */
export function useFileDrop(onFiles: (files: FileList | File[]) => Promise<void>) {
  const [dragging, setDragging] = useState(false);

  const hasFiles = (event: React.DragEvent) => event.dataTransfer.types.includes('Files');

  const dropProps = {
    onDragEnter: (event: React.DragEvent<HTMLElement>) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(true);
    },
    onDragOver: (event: React.DragEvent<HTMLElement>) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setDragging(true);
    },
    onDragLeave: (event: React.DragEvent<HTMLElement>) => {
      if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
      setDragging(false);
    },
    onDrop: (event: React.DragEvent<HTMLElement>) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDragging(false);
      if (event.dataTransfer.files.length > 0) void onFiles(event.dataTransfer.files);
    },
  };

  return { dragging, dropProps };
}
