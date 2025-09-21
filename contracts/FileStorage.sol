// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

/// @title Simple on-chain File Storage (stores IPFS CIDs per user)
/// @notice Stores IPFS CIDs per address and emits an event for each upload.
contract FileStorage {
    /// @dev A stored file record
    struct File {
        string cid;
        uint256 timestamp;
    }

    /// @dev Emitted when a user uploads a file (CID stored on-chain).
    /// @param owner the file uploader
    /// @param cid the IPFS CID (string)
    /// @param timestamp block timestamp when stored
    event FileUploaded(address indexed owner, string cid, uint256 timestamp);

    /// @dev Mapping from owner address to an array of their files
    mapping(address => File[]) private filesByOwner;

    /// @notice Store a file's CID for the caller
    /// @param cid The IPFS CID (e.g. starts with Qm or bafy...)
    function addFile(string calldata cid) external {
        filesByOwner[msg.sender].push(File({ cid: cid, timestamp: block.timestamp }));
        emit FileUploaded(msg.sender, cid, block.timestamp);
    }

    /// @notice Get files of an arbitrary user
    /// @param user address to query
    /// @return The array of File structs (cid + timestamp)
    function getFilesOf(address user) external view returns (File[] memory) {
        return filesByOwner[user];
    }

    /// @notice Get files of the caller
    /// @return The array of File structs (cid + timestamp)
    function getMyFiles() external view returns (File[] memory) {
        return filesByOwner[msg.sender];
    }
}
