const shapes={
 sun:'M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0ZM12 1.5V4M12 20v2.5M1.5 12H4M20 12h2.5M4.6 4.6 6.4 6.4M17.6 17.6l1.8 1.8M4.6 19.4l1.8-1.8M17.6 6.4l1.8-1.8',
 cloud:'M6.5 18.3a4.6 4.6 0 0 1-.9-9.1A6.6 6.6 0 0 1 18.5 11a3.7 3.7 0 1 1-.2 7.3Z',
 rain:'M6.3 14.5A4.1 4.1 0 0 1 5.8 6.4a6.4 6.4 0 0 1 12.1 1.2 3.6 3.6 0 1 1 0 6.9ZM7.5 17.4l-1.4 3M12.8 17.4l-1.7 4.2M18 17.4l-1.3 3',
 rise:'M2 17h20M6 20.5h12M6.5 17a5.5 5.5 0 0 1 11 0M12 8V1.7M9.2 4.5 12 1.7l2.8 2.8M3.4 9.5l1.7 1.7M20.6 9.5l-1.7 1.7',
 noon:'M3 21h18M15.8 10a3.8 3.8 0 1 1-7.6 0 3.8 3.8 0 1 1 7.6 0ZM12 2v1.3m0 13.4V18M4 10h1.3m13.4 0H20M6 4l1.3 1.3M16.7 14.7 18 16M6 16l1.3-1.3M16.7 5.3 18 4',
 set:'M2 17h20M6 20.5h12M6.5 17a5.5 5.5 0 0 1 11 0M12 1.7V8M9.2 5.2 12 8l2.8-2.8M3.4 9.5l1.7 1.7M20.6 9.5l-1.7 1.7',
 window:'M4 20V10a8 8 0 0 1 16 0v10M2 21h20M4 10h16M12 2v18M6.4 4.6 12 10l5.6-5.4',
 pause:'M8 5v14M16 5v14', play:'M6.5 4 19 12 6.5 20Z',
 wind:'M2.8 7.8h9.7a2.7 2.7 0 1 0-2.7-2.7M2.6 12h16a2.7 2.7 0 1 0-2.7-2.7M3.9 16.1h9.4a2.7 2.7 0 1 1-2.7 2.7',
 grab:'M6.9 14.6 5 12.3A1.8 1.8 0 0 0 2.4 15L7 20q1.4 1.6 4.3 1.6h3.3q5.8 0 5.8-6.2V9a1.75 1.75 0 0 0-3.5 0v2.1-5a1.69 1.69 0 0 0-3.38 0V10 4a1.75 1.75 0 0 0-3.5 0v6-4a1.56 1.56 0 0 0-3.12 0z',
 up:'M5 15.5 12 8.5 19 15.5',down:'M5 8.5 12 15.5 19 8.5',left:'M15.5 5 8.5 12 15.5 19',right:'M8.5 5 15.5 12 8.5 19',
 bulb:'M9.5 21H14.5M9 17C9 14 5.5 13 5.5 8.7A6.5 6.5 0 1 1 18.5 8.7C18.5 13 15 14 15 17ZM12 16V11M9.5 9 12 11 14.5 9',
 sliders:'M3 7h4m5 0h9M3 17h10m5 0h3M12 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
 expand:'M8 4H4V8M16 4H20V8M8 20H4V16M16 20H20V16',shrink:'M4 8H8V4M20 8H16V4M4 16H8V20M20 16H16V20',
 close:'M5.6 5.6 18.4 18.4M5.6 18.4 18.4 5.6',
 open:'M6 18 18 6M7 6H18V17',reset:'M4 5v5h5M4 10A8 8 0 1 1 6 17',
 photo:'M4 4.5H20Q21 4.5 21 6V18Q21 19.5 19 19.5H5Q3 19.5 3 18V6Q3 4.5 4 4.5ZM3 16 8 11 12 15 16 10 21 16M14 8a1.18 1.18 0 1 1-2.36 0 1.18 1.18 0 1 1 2.36 0',
 help:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0M9 9a3 3 0 1 1 4.5 2.6Q12 12.5 12 14M12 17h.01',
 walk:'M13.5 4A1.5 1.5 0 1 1 10.5 4a1.5 1.5 0 1 1 3 0M5 13 7 9 11.5 7 15 11 20 12M11.5 7 10 14 15 17 17 22M5 21 8 19 10 14'
}
export function icon(key){return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${shapes[key]}"/></svg>`}
for(const el of document.querySelectorAll('[data-i]'))el.innerHTML=icon(el.dataset.i)
export const by=id=>document.getElementById(id)
export const rooms=['living','table','entry','hall','main','balcony','guest','study','kitchen','bath','vanity','wash']
export const extra=['sofa','vista','suite','tea','shower','duvet','cove','veil','reading','laundry']
export const pinPoints={living:[5.907,8.572],table:[6.56,3.46],wash:[5.7,11.275],entry:[6.49,5.036],bath:[.887,4.338],main:[1.71,8.341],study:[3.41,1.321],kitchen:[6.59,1.282],hall:[3.875,5.014],guest:[9.7,8.385],vanity:[2.814,3.507],balcony:[1.72,11.244]}
export function drawPlan(plan,mini){
 const rect=([x0,x1,y0,y1])=>`<rect x="${x0}" y="${y0}" width="${x1-x0}" height="${y1-y0}" rx=".02"/>`
 const tile=(name,x,y,w,h,r=.08)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/>`
 return `<svg aria-hidden="true" viewBox="-.35 -.8 12 13.2" xmlns="http://www.w3.org/2000/svg">
 <g class="linework">
 <path d="M1.8 0H7.9V5.8H11.3V10.5H7.9V12.1H0V2.2H1.8Z" fill="#eee7da" stroke="#544c40" stroke-width=".062"/>
 <path d="M1.8 0H5.2V3.13H1.8ZM0 5.7H3.7V10.5H0ZM7.9 5.8H11.3V10.5H7.9Z" fill="#ded5c6"/>
 <g fill="#bbaa92" stroke="#8d7a63" stroke-width=".025">${plan.furniture.filter((_,i)=>i>=12&&![16,18,19,21,33,46,54].includes(i)).map(rect).join('')}</g>
 <g stroke="#ab977d" stroke-width=".039" fill="#fbf6ec">${tile('double',.339,7.443,1.993,1.86)}${tile('double2',9.134,7.79,1.94,1.804)}
 ${tile('',6.828,7.364,.848,2.599,.149)}${tile('',6.89,7.391,.542,1.252)}${tile('',6.89,8.686,.542,1.252)}
 ${tile('',.293,4.821,1.304,.644,.2)}${tile('',5.391,2.805,.7,1.308)}
 <circle cx="5.942" cy="8.45" r=".425"/><circle cx="5.948" cy="9.133" r=".334"/>
 <path d="M.516 7.46V9.26M10.886 7.79V9.56" stroke-width=".14"/></g>
 <g fill="#534b3f">${plan.walls.map(rect).join('')}</g>
 <path d="M.6 12.1h2.7m.8 0h3.4m1.3-1.6h1.6M.38 2.2h1.04M2.72 0h1.56m1.845 0h1.14" stroke="#9bafa8" stroke-width=".166"/>
 </g>
 <g id="${mini?'tinyArrow':'planArrow'}">
 <path d="M0 0 -1.2 -1.85Q0 -2.54 1.2 -1.85Z" fill="#b4592d" opacity=".22"/>
 <path d="M0 -.572 .419 .385 0 .21 -.419 .385Z" stroke="#fcf4e7" stroke-width=".1" fill="#ad4d26" stroke-linejoin="round"/>
 </g></svg>`
}
