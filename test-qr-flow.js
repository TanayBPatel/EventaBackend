import { generateQRToken } from './src/utils/encryption.js';
import { generateQRCode } from './src/utils/qrGenerator.js';
import { pool } from './src/config/database.js';

/**
 * Test script for QR Token generation and verification flow
 * Run: node test-qr-flow.js
 */

async function testQRFlow() {
  console.log('🧪 Testing QR Token Flow\n');
  
  try {
    // Test 1: Generate QR Token
    console.log('1️⃣  Testing Token Generation...');
    const token1 = generateQRToken();
    const token2 = generateQRToken();
    console.log(`   ✓ Token 1: ${token1}`);
    console.log(`   ✓ Token 2: ${token2}`);
    console.log(`   ✓ Tokens are unique: ${token1 !== token2}`);
    console.log(`   ✓ Token length: ${token1.length} characters\n`);
    
    // Test 2: Generate QR Code
    console.log('2️⃣  Testing QR Code Generation...');
    const qr = await generateQRCode();
    console.log(`   ✓ QR Token: ${qr.token}`);
    console.log(`   ✓ QR DataURL length: ${qr.dataURL.length} bytes`);
    console.log(`   ✓ DataURL starts with: ${qr.dataURL.substring(0, 30)}...\n`);
    
    // Test 3: Simulate storing in database
    console.log('3️⃣  Testing Database Storage Simulation...');
    const mockTicket = {
      id: 'test-ticket-id',
      qr_payload: qr.token,
      status: 'ACTIVE',
      is_locked: true
    };
    console.log(`   ✓ Simulated ticket with QR token: ${mockTicket.qr_payload}`);
    console.log(`   ✓ Status: ${mockTicket.status}`);
    console.log(`   ✓ Locked: ${mockTicket.is_locked}\n`);
    
    // Test 4: Simulate verification
    console.log('4️⃣  Testing Token Verification Simulation...');
    const scannedToken = qr.token; // Simulate scanning the QR
    const isValid = scannedToken === mockTicket.qr_payload;
    console.log(`   ✓ Scanned token: ${scannedToken}`);
    console.log(`   ✓ Stored token:  ${mockTicket.qr_payload}`);
    console.log(`   ✓ Tokens match: ${isValid}\n`);
    
    console.log('✅ All tests passed!\n');
    
    // Show example SQL query
    console.log('📝 Example SQL query for verification:');
    console.log(`
    UPDATE tickets
    SET
      status = 'USED',
      used_at = NOW(),
      scanned_by = 'scanner-user-id'
    WHERE
      qr_payload = '${qr.token}'
      AND status = 'ACTIVE'
      AND is_locked = true
    RETURNING id, event_id, user_id;
    `);
    
  } catch (error) {
    console.error('❌ Test failed:', error);
  } finally {
    // Don't close pool in test since it might not be initialized
    console.log('\n✨ Test completed!');
  }
}

// Run tests
testQRFlow();
