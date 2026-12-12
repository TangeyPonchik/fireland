// Резолвер для тестов: подменяет "three" заглушкой и дорисовывает заглушку
// canvas, которой пользуется textures.js при сборке атласа под Node.
import { register } from 'node:module';

register('./resolver.mjs', import.meta.url);
