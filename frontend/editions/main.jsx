import { createRoot } from 'react-dom/client';
import Summit from './designs/Summit';
import Edition from './designs/Edition';
import Relay from './designs/Relay';
import Forma from './designs/Forma';
import Sidekick from './designs/Sidekick';
import App from './App';
createRoot(document.getElementById('root')).render(<App choices={{Summit,Edition,Relay,Forma,Sidekick}}/>);
