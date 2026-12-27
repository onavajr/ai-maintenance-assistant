(()=>{
 const button=document.querySelector(".menu"),nav=document.querySelector("#navigation");
 function close(){button.setAttribute("aria-expanded","false");button.setAttribute("aria-label","Open navigation");nav.classList.remove("open")}
 button.addEventListener("click",()=>{const on=button.getAttribute("aria-expanded")!=="true";button.setAttribute("aria-expanded",String(on));button.setAttribute("aria-label",on?"Close navigation":"Open navigation");nav.classList.toggle("open",on)});
 nav.querySelectorAll("a").forEach(a=>a.addEventListener("click",close));document.addEventListener("keydown",e=>{if(e.key==="Escape")close()});
 const config=window.MA_SITE||{};let app;
 try{const u=new URL(config.applicationUrl);if(u.protocol==="https:"&&!u.username&&!u.password)app=u.href}catch{}
 if(app){document.querySelectorAll("[data-app]").forEach(a=>{a.href=app;a.hidden=false});document.querySelector("#app-status").textContent="Already have a company account? Open the secure application to sign in."}
 const email=String(config.contactEmail||"").trim();
 if(/^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$/.test(email)){const a=document.querySelector("#contact-link");a.href="mailto:"+encodeURI(email)+"?subject=Maintenance%20Assistant%20beta%20inquiry";a.hidden=false;document.querySelector("#contact-status").textContent="Contact our team for company onboarding and beta access. Please do not include confidential equipment records."}
 document.querySelector("#year").textContent=String(new Date().getFullYear());
})();
