import { Logo } from "./Logo";

/** Inline script, runs before the first paint: in the installed app, show the branded launch
 *  screen once per app start. In a normal browser tab it never appears. */
export const launchScript = `try{var s=matchMedia('(display-mode: standalone)').matches||navigator.standalone;if(s){document.documentElement.classList.add('app');if(!sessionStorage.getItem('hrm-launched')){sessionStorage.setItem('hrm-launched','1');document.documentElement.classList.add('launching');setTimeout(function(){document.documentElement.classList.add('launched')},850);setTimeout(function(){document.documentElement.classList.remove('launching','launched')},1350)}}}catch(e){}`;

export function LaunchScreen() {
  return (
    <div className="launch" aria-hidden="true">
      <div className="launch-logo"><Logo variant="white-since" height={78} /></div>
      <div className="launch-tag">Smart chemistry. Trusted legacy.</div>
      <div className="launch-foot">HRM</div>
    </div>
  );
}
