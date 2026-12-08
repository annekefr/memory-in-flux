const gallery=document.getElementById('gallery');
const viewer=document.getElementById('viewer');
const stage=document.getElementById('stage');
const canvas=document.getElementById('image-canvas');
const ctx=canvas.getContext('2d');
const modal=document.getElementById('upload-modal');
const fileInput=document.getElementById('file-input');
const uploadButton=document.getElementById('upload-submit');
const notice=document.getElementById('notice');
const emptyState=document.getElementById('empty-state');
const commentList=document.getElementById('comment-list');
const commentForm=document.getElementById('comment-form');
const commentNotice=document.getElementById('comment-notice');

let images=[];
let activeImage=null;
let source=new Image();
let startedAt=0;
let seenAt='';
let seconds=0;
let points=[];
let lastPointerSample=0;
let pointerX=.5;
let timer=null;
let drawCanvas=document.createElement('canvas');
let drawContext=drawCanvas.getContext('2d');

async function loadImages(){
  const response=await fetch('/api/images');
  if(!response.ok)throw new Error('Could not load the archive.');
  images=await response.json();
  renderGallery();
}

function renderGallery(){
  gallery.innerHTML='';
  if(emptyState)emptyState.hidden=images.length>0;
  images.forEach((image,index)=>{
    const row=document.createElement('article');
    row.className='gallery-row';
    row.tabIndex=0;
    row.setAttribute('role','button');
    row.setAttribute('aria-label',`Open image ${image.title}, uploaded ${new Date(image.uploadedAt).toLocaleDateString()}, ${image.views} views`);
    const uploaded=new Date(image.uploadedAt).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
    const imageLink=document.createElement('span');
    imageLink.className='image-link';
    const photoWidth=250+(index%4)*26;
    imageLink.style.width=`min(${photoWidth}px,100%)`;
    const number=document.createElement('span');
    number.className='row-index';number.textContent=String(index+1).padStart(3,'0');
    const photo=document.createElement('img');
    photo.src=`${image.file}&view=${image.views}`;photo.alt=image.title;photo.loading='lazy';
    imageLink.append(number,photo);
    const date=document.createElement('span');date.className='date';date.textContent=uploaded;
    const views=document.createElement('span');views.className='views';views.append(document.createTextNode(image.views));
    const label=document.createElement('small');label.textContent='Views';views.append(label);
    row.append(date,imageLink,views);
    row.addEventListener('click',()=>openImage(image,index));
    row.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();openImage(image,index)}});
    gallery.append(row);
  });
  document.getElementById('image-count').textContent=String(images.length).padStart(2,'0');
}

function openImage(image,index){
  activeImage=image;seconds=0;points=[];pointerX=.5;startedAt=Date.now();seenAt=new Date(startedAt).toISOString();
  document.getElementById('view-id').textContent=`Archive image ${String(index+1).padStart(3,'0')}`;
  document.getElementById('view-title').textContent=image.title;
  document.getElementById('view-date').textContent=`Uploaded ${new Date(image.uploadedAt).toLocaleDateString()}`;
  document.getElementById('seen-at').textContent=new Date(seenAt).toLocaleTimeString();
  document.getElementById('duration').textContent='0 sec';
  document.getElementById('pointer').textContent='—';
  document.getElementById('progress').style.width='0%';
  viewer.classList.add('open');document.body.style.overflow='hidden';
  loadComments(image.id);
  source=new Image();source.onload=()=>drawImage(image.file);source.onerror=()=>{document.getElementById('view-title').textContent='Image could not be loaded';};
  source.src=`${image.file}&visit=${startedAt}`;
  clearInterval(timer);
  timer=setInterval(()=>{seconds=Math.floor((Date.now()-startedAt)/1000);document.getElementById('duration').textContent=`${seconds} sec`;document.getElementById('progress').style.width=`${Math.min(100,seconds/120*100)}%`;drawImage(image.file)},500);
}

function renderComments(comments){
  document.getElementById('comment-count').textContent=String(comments.length);
  commentList.replaceChildren();
  if(!comments.length){const empty=document.createElement('p');empty.className='comment-empty';empty.textContent='No notes yet. Leave the first one.';commentList.append(empty);return;}
  comments.slice().reverse().forEach(comment=>{
    const item=document.createElement('article');item.className='comment-item';
    const meta=document.createElement('div');meta.className='comment-meta';
    const name=document.createElement('strong');name.textContent=comment.name;
    const time=document.createElement('time');time.dateTime=comment.createdAt;time.textContent=new Date(comment.createdAt).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
    const text=document.createElement('p');text.textContent=comment.text;
    meta.append(name,time);item.append(meta,text);commentList.append(item);
  });
}

async function loadComments(imageId){
  commentList.replaceChildren();const loading=document.createElement('p');loading.className='comment-empty';loading.textContent='Loading comments…';commentList.append(loading);
  commentNotice.textContent='';commentForm.reset();
  try{const response=await fetch(`/api/images/${imageId}/comments`);const data=await response.json();if(!response.ok)throw new Error(data.error||'Could not load comments.');if(activeImage?.id===imageId)renderComments(data);}
  catch(error){if(activeImage?.id===imageId){commentList.replaceChildren();const message=document.createElement('p');message.className='comment-empty';message.textContent=error.message;commentList.append(message);}}
}

commentForm.addEventListener('submit',async event=>{
  event.preventDefault();if(!activeImage)return;
  const imageId=activeImage.id;const submit=document.getElementById('comment-submit');submit.disabled=true;commentNotice.textContent='Saving…';
  try{const response=await fetch(`/api/images/${imageId}/comments`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:document.getElementById('comment-name').value,text:document.getElementById('comment-text').value})});const result=await response.json();if(!response.ok)throw new Error(result.error||'Could not save comment.');if(activeImage?.id===imageId){commentForm.reset();commentNotice.textContent='';const current=await fetch(`/api/images/${imageId}/comments`);if(!current.ok)throw new Error('Comment saved, but the list could not refresh.');renderComments(await current.json());}}
  catch(error){commentNotice.textContent=error.message;}
  finally{submit.disabled=false;}
});

function drawImage(){
  if(!source.complete||!source.naturalWidth)return;
  const bounds=stage.getBoundingClientRect();
  const fit=Math.min((bounds.width-24)/source.naturalWidth,(bounds.height-24)/source.naturalHeight,1);
  const width=Math.max(1,Math.round(source.naturalWidth*fit));
  const height=Math.max(1,Math.round(source.naturalHeight*fit));
  canvas.width=width;canvas.height=height;canvas.style.width=`${width}px`;canvas.style.height=`${height}px`;
  const resolution=Math.max(.18,1-Math.floor(seconds/3)*.055);
  drawCanvas.width=Math.max(12,Math.round(width*resolution));drawCanvas.height=Math.max(12,Math.round(height*resolution));
  drawContext.imageSmoothingEnabled=true;drawContext.clearRect(0,0,drawCanvas.width,drawCanvas.height);drawContext.drawImage(source,0,0,drawCanvas.width,drawCanvas.height);
  // The visit timestamp selects regions to copy from other parts of the image.
  const pixels=drawContext.getImageData(0,0,drawCanvas.width,drawCanvas.height),data=pixels.data;
  let seed=(Date.parse(seenAt)^(activeImage.views*2654435761))>>>0;if(!seed)seed=1;
  const random=()=>{seed=(seed*1664525+1013904223)>>>0;return seed;};
  const originalPixels=new Uint8ClampedArray(data);
  const area=drawCanvas.width*drawCanvas.height;
  const patchCount=Math.min(18,Math.max(6,Math.floor(area*.00005)));
  const basePatchSize=Math.max(8,Math.round(Math.min(drawCanvas.width,drawCanvas.height)*.015));
  for(let i=0;i<patchCount;i++){
    const targetX=random()%drawCanvas.width,targetY=random()%drawCanvas.height;
    const sourceX=random()%drawCanvas.width,sourceY=random()%drawCanvas.height;
    const size=basePatchSize+(random()%(basePatchSize*2));
    const patchWidth=Math.min(size,drawCanvas.width-targetX,drawCanvas.width-sourceX);
    const patchHeight=Math.min(size,drawCanvas.height-targetY,drawCanvas.height-sourceY);
    for(let row=0;row<patchHeight;row++){
      const from=((sourceY+row)*drawCanvas.width+sourceX)*4;
      const to=((targetY+row)*drawCanvas.width+targetX)*4;
      const bytes=patchWidth*4;
      data.set(originalPixels.subarray(from,from+bytes),to);
    }
  }
  drawContext.putImageData(pixels,0,0);ctx.imageSmoothingEnabled=false;ctx.clearRect(0,0,width,height);ctx.drawImage(drawCanvas,0,0,width,height);
  canvas.style.transform=`scale(${.82+pointerX*.36})`;
}

stage.addEventListener('pointermove',event=>{
  if(!activeImage)return;
  const bounds=stage.getBoundingClientRect();pointerX=Math.max(0,Math.min(1,(event.clientX-bounds.left)/bounds.width));
  const now=Date.now();if(now-lastPointerSample>90){points.push({x:pointerX,y:Math.max(0,Math.min(1,(event.clientY-bounds.top)/bounds.height)),at:now-startedAt});lastPointerSample=now;if(points.length>500)points.shift();}
  document.getElementById('pointer').textContent=`${Math.round(event.clientX)}, ${Math.round(event.clientY)} px`;drawImage();
});

async function closeImage(){
  if(!activeImage)return;
  clearInterval(timer);const image=activeImage;activeImage=null;viewer.classList.remove('open');document.body.style.overflow='';
  try{
    const response=await fetch(`/api/images/${image.id}/visits`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({seenAt,durationMs:Date.now()-startedAt,pointerPoints:points})});
    if(!response.ok)throw new Error('The visit could not be saved.');
    await loadImages();
  }catch(error){window.alert('The archive could not save that visit. Please check that the server is running.');}
}

document.getElementById('viewer-close').addEventListener('click',closeImage);
viewer.addEventListener('click',event=>{if(event.target===viewer)closeImage()});
window.addEventListener('resize',()=>{if(activeImage)drawImage()});
window.addEventListener('keydown',event=>{if(event.key==='Escape'){if(activeImage)closeImage();modal.classList.remove('open')}});

function openUpload(){modal.classList.add('open')}
document.getElementById('upload-open').addEventListener('click',openUpload);
document.getElementById('empty-upload')?.addEventListener('click',openUpload);
document.getElementById('upload-cancel').addEventListener('click',()=>modal.classList.remove('open'));
modal.addEventListener('click',event=>{if(event.target===modal)modal.classList.remove('open')});
fileInput.addEventListener('change',()=>{const file=fileInput.files[0];notice.textContent='';if(!file)return;if(!file.type.startsWith('image/')){notice.textContent='Please choose an image file.';return;}uploadButton.disabled=false;document.querySelector('#drop-zone b').textContent=file.name;});
uploadButton.addEventListener('click',async()=>{
  const file=fileInput.files[0];if(!file)return;
  const form=new FormData();form.append('image',file);form.append('title',file.name.replace(/\.[^.]+$/,'').replace(/[-_]/g,' '));
  uploadButton.disabled=true;notice.textContent='Adding image to the archive…';
  try{const response=await fetch('/api/images',{method:'POST',body:form});const result=await response.json();if(!response.ok)throw new Error(result.error||'Upload failed.');await loadImages();modal.classList.remove('open');fileInput.value='';document.querySelector('#drop-zone b').textContent='Choose an image';notice.textContent='';}
  catch(error){notice.textContent=error.message;}
  finally{uploadButton.disabled=!fileInput.files.length;}
});

loadImages().catch(error=>{console.error(error);notice.textContent=error.message;});
