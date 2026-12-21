const {test,expect}=require('@playwright/test');
test('accueil et quartier',async({page})=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/');
 await expect(page.getByRole('heading',{name:'Votre ville au quotidien'})).toBeVisible();
 await page.getByRole('button',{name:/Mon quartier/}).first().click();
 await expect(page.getByRole('heading',{name:'Mon quartier',exact:true}).first()).toBeVisible();
 await expect(page.getByText('Aucun favori.',{exact:false})).toBeVisible();
 expect(errors).toEqual([]);
});