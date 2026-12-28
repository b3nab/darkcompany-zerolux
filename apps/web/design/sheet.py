import sys
from PIL import Image
d='/private/tmp/zl-design-3/apps/web/design/shots/'; cols=int(sys.argv[1]); out=sys.argv[2]; im=[Image.open(d+n+'.png').convert('RGB') for n in sys.argv[3:]]
w=max(i.width for i in im); h=max(i.height for i in im); r=(len(im)+cols-1)//cols; o=Image.new('RGB',(cols*(w+16)-16,r*(h+16)-16),(128,128,128))
for k,i in enumerate(im): o.paste(i,((k%cols)*(w+16),(k//cols)*(h+16)))
o.save(d+out+'.png')
