/** Spec 015: claves de los objetos de un video en el bucket (mismas que el catálogo). */
const VIDEO_ID = /^[0-9a-f]{32}$/;

export function videoKeys(videoId: string) {
  if (!VIDEO_ID.test(videoId)) throw new Error('Id de video inválido');
  return { video: `videos/${videoId}/video`, captions: `videos/${videoId}/captions.es.vtt` };
}
