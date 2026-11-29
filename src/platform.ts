import { Capacitor } from '@capacitor/core';

/** Android アプリ（Capacitor）として動いているか */
export const isAndroid = Capacitor.getPlatform() === 'android';
