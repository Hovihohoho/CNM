const express = require('express');
const multer = require('multer');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, ScanCommand, PutCommand, DeleteCommand, GetCommand } = require("@aws-sdk/lib-dynamodb");
const { S3Client, PutObjectCommand, DeleteObjectCommand } = require("@aws-sdk/client-s3");
require('dotenv').config();

const app = express();
app.set('view engine', 'ejs');
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

// Cấu hình AWS Clients [cite: 27]
const dbClient = new DynamoDBClient({ region: process.env.REGION });
const docClient = DynamoDBDocumentClient.from(dbClient);
const s3Client = new S3Client({ region: process.env.REGION });

const upload = multer({ storage: multer.memoryStorage() });

// 1. READ: Xem danh sách sản phẩm [cite: 36, 37]
app.get('/', async (req, res) => {
    try {
        const data = await docClient.send(new ScanCommand({ TableName: process.env.DYNAMODB_TABLE_NAME }));
        res.render('index', { products: data.Items });
    } catch (err) {
        res.status(500).send(err.message);
    }
});

// 2. CREATE: Thêm sản phẩm mới [cite: 32, 34]
app.get('/add', (req, res) => res.render('add'));

app.post('/add', upload.single('image'), async (req, res) => {
    const { name, price, quantity } = req.body;
    const file = req.file;
    const imageKey = `${Date.now()}_${file.originalname}`;

    try {
        // Upload ảnh lên S3 [cite: 34]
        await s3Client.send(new PutObjectCommand({
            Bucket: process.env.S3_BUCKET_NAME,
            Key: imageKey,
            Body: file.buffer,
            ContentType: file.mimetype
        }));

        const imageUrl = `https://${process.env.S3_BUCKET_NAME}.s3.${process.env.REGION}.amazonaws.com/${imageKey}`;

        // Lưu vào DynamoDB [cite: 35]
        await docClient.send(new PutCommand({
            TableName: process.env.DYNAMODB_TABLE_NAME,
            Item: { id: uuidv4(), name, price: Number(price), quantity: Number(quantity), url_image: imageUrl }
        }));
        res.redirect('/');
    } catch (err) { res.status(500).send(err.message); }
});

// 3. DELETE: Xóa sản phẩm và ảnh [cite: 42, 44]
app.post('/delete/:id', async (req, res) => {
    try {
        const { id } = req.params;
        // Lấy thông tin để tìm URL ảnh trước khi xóa
        const item = await docClient.send(new GetCommand({ TableName: process.env.DYNAMODB_TABLE_NAME, Key: { id } }));
        
        if (item.Item && item.Item.url_image) {
            const key = item.Item.url_image.split('/').pop();
            await s3Client.send(new DeleteObjectCommand({ Bucket: process.env.S3_BUCKET_NAME, Key: key }));
        }

        await docClient.send(new DeleteCommand({ TableName: process.env.DYNAMODB_TABLE_NAME, Key: { id } }));
        res.redirect('/');
    } catch (err) { res.status(500).send(err.message); }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running at http://localhost:${PORT}`));
// Lấy thông tin sản phẩm để hiển thị lên form sửa
app.get('/edit/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const data = await docClient.send(new GetCommand({
            TableName: process.env.DYNAMODB_TABLE_NAME,
            Key: { id }
        }));
        res.render('edit', { product: data.Item });
    } catch (err) {
        res.status(500).send(err.message);
    }
});

// Xử lý cập nhật dữ liệu
app.post('/edit/:id', upload.single('image'), async (req, res) => {
    const { id } = req.params;
    const { name, price, quantity, currentImageUrl } = req.body;
    let imageUrl = currentImageUrl;

    try {
        // Nếu người dùng chọn ảnh mới, upload lên S3
        if (req.file) {
            const imageKey = `${Date.now()}_${req.file.originalname}`;
            await s3Client.send(new PutObjectCommand({
                Bucket: process.env.S3_BUCKET_NAME,
                Key: imageKey,
                Body: req.file.buffer,
                ContentType: req.file.mimetype
            }));
            imageUrl = `https://${process.env.S3_BUCKET_NAME}.s3.${process.env.REGION}.amazonaws.com/${imageKey}`;
        }

        // Cập nhật lại trong DynamoDB
        await docClient.send(new PutCommand({
            TableName: process.env.DYNAMODB_TABLE_NAME,
            Item: { 
                id, 
                name, 
                price: Number(price), 
                quantity: Number(quantity), 
                url_image: imageUrl 
            }
        }));
        res.redirect('/');
    } catch (err) { res.status(500).send(err.message); }
});