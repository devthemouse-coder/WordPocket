import { createApp } from 'vue'
import App from './App.vue'
import './style.css'

createApp(App).mount('#app')
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register(new URL('sw.js', document.baseURI)).catch(error => console.error('Service worker registration failed:', error)))
}
