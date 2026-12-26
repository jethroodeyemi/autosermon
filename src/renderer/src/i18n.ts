/** Sets the window's language to the app's. Each window's entry imports this first. */
import { speak } from '@/lib/language'

if (window.autosermonLanguage) speak(window.autosermonLanguage)
